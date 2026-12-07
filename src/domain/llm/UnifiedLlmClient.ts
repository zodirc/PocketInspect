/**
 * @file src/domain/llm/UnifiedLlmClient.ts
 * @brief 双槽路由、协议分发、指数退避与 Token 账本。
 */

import type { AssistantTurnResult, LlmToolSchema, LlmWireProtocol, ModelProviderProfile, ModelRoutingConfig, StreamDelta, UnifiedMessage } from '../../types/llm';
import type { LlmStreamEvent, LlmTransportPort } from '../../services/native/ports';
import { createId } from '../../utils/ids';
import { sleep } from '../../utils/sleep';
import { AnthropicMessagesAdapter } from './adapters/AnthropicMessagesAdapter';
import { GeminiAdapter } from './adapters/GeminiAdapter';
import { OpenAICompatAdapter } from './adapters/OpenAICompatAdapter';
import type { ProtocolAdapter } from './adapters/types';
import { classifyHttpFailure, LlmClientError } from './LlmClientError';
import { SseFrameParser } from './SseFrameParser';

/**
 * @brief 一次补全请求。
 */
export interface ChatRequest {
  profile: ModelProviderProfile;
  messages: UnifiedMessage[];
  tools: LlmToolSchema[];
  maxOutputTokens?: number;
  signal?: AbortSignal;
  onDelta?: (delta: StreamDelta) => void;
}

/**
 * @brief 选择协议适配器。
 * @param protocol 线协议。
 * @returns 适配器。
 */
export function adapterFor(protocol: LlmWireProtocol): ProtocolAdapter {
  if (protocol === 'anthropic-messages') {
    return new AnthropicMessagesAdapter();
  }
  if (protocol === 'google-gemini') {
    return new GeminiAdapter();
  }
  return new OpenAICompatAdapter();
}

/**
 * @brief 把传输层抛出的错误收成客户端错误，保留已有错误码。
 * @param error 捕获到的异常。
 * @returns 可按码分支的错误。
 */
export function asLlmError(error: unknown): LlmClientError {
  if (error instanceof LlmClientError) {
    return error;
  }
  const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : null;
  const message = error instanceof Error ? error.message : String(error);
  return classifyHttpFailure(0, code, message);
}

/**
 * @brief 解析实际使用的轻量模型。缺省回退主力模型。
 * @param routing 路由配置。
 * @returns 轻量模型配置。
 */
export function resolveFastProfile(routing: ModelRoutingConfig): ModelProviderProfile {
  return routing.fastProfile ?? routing.primaryProfile;
}

/**
 * @brief 统一模型客户端。
 */
export class UnifiedLlmClient {
  /**
   * @brief 创建客户端。
   * @param transport 原生传输端口。
   * @param random 抖动随机源，测试可注入。
   */
  constructor(
    private readonly transport: LlmTransportPort,
    private readonly random: () => number = Math.random,
  ) {}

  /**
   * @brief 发起流式补全。可重试错误最多再试两次。
   * @param request 补全请求。
   * @returns 助手回合。
   */
  async streamChat(request: ChatRequest): Promise<AssistantTurnResult> {
    let lastError: LlmClientError | null = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (request.signal?.aborted) {
        throw new LlmClientError('ERR_LLM_CANCELLED', '调用已取消', false);
      }
      try {
        return await this.once(request);
      } catch (error) {
        const wrapped = asLlmError(error);
        lastError = wrapped;
        if (!wrapped.retryable || attempt === 2) {
          throw wrapped;
        }
        await sleep(this.backoffMs(attempt, wrapped.retryAfterSeconds), request.signal);
      }
    }
    throw lastError ?? new LlmClientError('ERR_UNKNOWN', '模型调用失败', false);
  }

  /**
   * @brief 用极短提示验证端点与凭据是否可用。
   * @param profile 模型配置。
   * @param signal 中止信号。
   * @returns 连通时为真。
   */
  async testConnection(profile: ModelProviderProfile, signal?: AbortSignal): Promise<boolean> {
    await this.streamChat({
      profile,
      messages: [
        { role: 'system', content: '你是连通性探针。' },
        { role: 'user', content: 'ping' },
      ],
      tools: [],
      maxOutputTokens: 16,
      signal,
    });
    return true;
  }

  /**
   * @brief 执行单次流式请求。
   * @param request 补全请求。
   * @returns 助手回合。
   */
  private once(request: ChatRequest): Promise<AssistantTurnResult> {
    const adapter = adapterFor(request.profile.protocol);
    const wire = adapter.build({
      profile: request.profile,
      messages: request.messages,
      tools: request.tools,
      maxOutputTokens: request.maxOutputTokens ?? request.profile.maxOutputTokens,
    });
    const requestId = createId('llm');
    const parser = new SseFrameParser();
    const accumulator = adapter.createAccumulator();
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (callback: () => void) => {
        if (settled) {
          return;
        }
        settled = true;
        unsubscribe();
        request.signal?.removeEventListener('abort', onAbort);
        callback();
      };
      const onAbort = () => {
        void this.transport.cancelStream(requestId);
        finish(() => reject(new LlmClientError('ERR_LLM_CANCELLED', '调用已取消', false)));
      };
      const unsubscribe = this.transport.subscribe((event: LlmStreamEvent) => {
        if (event.requestId !== requestId) {
          return;
        }
        if (event.eventType === 'CHUNK' && event.chunk) {
          for (const frame of parser.push(event.chunk)) {
            for (const delta of accumulator.push(frame)) {
              request.onDelta?.(delta);
            }
          }
          return;
        }
        if (event.eventType === 'COMPLETE') {
          for (const frame of parser.flush()) {
            for (const delta of accumulator.push(frame)) {
              request.onDelta?.(delta);
            }
          }
          finish(() => resolve(accumulator.finish()));
          return;
        }
        if (event.eventType === 'ERROR') {
          const failure = classifyHttpFailure(event.statusCode, event.errorCode, event.errorMessage ?? '流式请求失败');
          const withRetry = new LlmClientError(
            failure.code,
            failure.message,
            failure.retryable,
            failure.statusCode,
            event.retryAfterSeconds,
          );
          finish(() => reject(withRetry));
        }
      });
      request.signal?.addEventListener('abort', onAbort, { once: true });
      void this.transport
        .startStream({
          requestId,
          profileId: request.profile.id,
          endpointUrl: wire.endpointUrl,
          authHeaderName: wire.authHeaderName,
          authSchemePrefix: wire.authSchemePrefix,
          extraHeadersJson: JSON.stringify(wire.extraHeaders),
          bodyJson: JSON.stringify(wire.body),
          connectTimeoutMs: 15000,
          idleReadTimeoutMs: 45000,
        })
        .catch(error => {
          finish(() => reject(asLlmError(error)));
        });
    });
  }

  /**
   * @brief 计算退避时间。优先遵守 Retry-After，否则 1 秒后 2.5 秒并加百分之二十抖动。
   * @param attempt 已失败次数，从 0 开始。
   * @param retryAfterSeconds 服务端建议等待。
   * @returns 毫秒。
   */
  private backoffMs(attempt: number, retryAfterSeconds: number): number {
    if (retryAfterSeconds > 0) {
      return retryAfterSeconds * 1000;
    }
    const base = attempt === 0 ? 1000 : 2500;
    const jitter = 0.8 + this.random() * 0.4;
    return Math.round(base * jitter);
  }
}
