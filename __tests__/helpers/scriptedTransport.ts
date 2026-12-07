/**
 * @file __tests__/helpers/scriptedTransport.ts
 * @brief 按脚本回放 SSE 的传输替身，供协议与 Agent 测试使用。
 */

import type { LlmStreamEvent, LlmStreamRequest, LlmTransportPort } from '../../src/services/native/ports';

/**
 * @brief 内存传输。startStream 期间同步发出脚本事件。
 */
export class ScriptedLlmTransport implements LlmTransportPort {
  readonly requests: LlmStreamRequest[] = [];
  private readonly listeners = new Set<(event: LlmStreamEvent) => void>();
  private readonly credentials = new Map<string, { origin: string; allowPlain: boolean; mask: string }>();

  /**
   * @brief 创建脚本传输。
   * @param script 按调用序号返回事件，可以先等待再返回。requestId 会被覆盖为真实值。
   */
  constructor(private readonly script: (request: LlmStreamRequest, index: number) => LlmStreamEvent[] | Promise<LlmStreamEvent[]>) {}

  /**
   * @brief 记录脱敏后的凭据，不保留明文。
   */
  async saveCredential(profileId: string, allowedOrigin: string, allowPlainHttpLan: boolean, apiKey: string) {
    const mask = apiKey.length <= 8 ? '***' : `${apiKey.slice(0, 3)}...${apiKey.slice(-4)}`;
    this.credentials.set(profileId, { origin: allowedOrigin, allowPlain: allowPlainHttpLan, mask });
    return mask;
  }

  /**
   * @brief 查询凭据是否存在。
   */
  async hasCredential(profileId: string) {
    return this.credentials.has(profileId);
  }

  /**
   * @brief 删除凭据。
   */
  async deleteCredential(profileId: string) {
    return this.credentials.delete(profileId);
  }

  /**
   * @brief 发出脚本事件。
   */
  async startStream(request: LlmStreamRequest) {
    const index = this.requests.length;
    this.requests.push(request);
    const events = await this.script(request, index);
    for (const event of events) {
      for (const listener of this.listeners) {
        listener({ ...event, requestId: request.requestId });
      }
    }
  }

  /**
   * @brief 取消当前没有底层套接字，测试里记为空操作。
   */
  async cancelStream() {
    return undefined;
  }

  /**
   * @brief 订阅事件。
   */
  subscribe(listener: (event: LlmStreamEvent) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

/**
 * @brief 把 JSON 块包成 OpenAI SSE，并追加完成事件。
 * @param payloads 增量对象或 `[DONE]`。
 * @param statusCode 完成时的状态码。
 * @returns 事件列表。
 */
export function openAiSse(payloads: Array<Record<string, unknown> | '[DONE]'>, statusCode = 200): LlmStreamEvent[] {
  const chunks = payloads.map(payload => (payload === '[DONE]' ? 'data: [DONE]\n\n' : `data: ${JSON.stringify(payload)}\n\n`));
  return [
    { requestId: '', eventType: 'OPEN', statusCode, chunk: null, retryAfterSeconds: -1, errorCode: null, errorMessage: null },
    ...chunks.map(chunk => ({
      requestId: '',
      eventType: 'CHUNK' as const,
      statusCode,
      chunk,
      retryAfterSeconds: -1,
      errorCode: null,
      errorMessage: null,
    })),
    { requestId: '', eventType: 'COMPLETE', statusCode, chunk: null, retryAfterSeconds: -1, errorCode: null, errorMessage: null },
  ];
}

/**
 * @brief 构造一个错误事件。
 * @param statusCode HTTP 状态。
 * @param errorCode 错误码。
 * @param retryAfterSeconds 重试等待。
 * @returns 事件列表。
 */
export function errorEvents(statusCode: number, errorCode: string, retryAfterSeconds = -1): LlmStreamEvent[] {
  return [
    {
      requestId: '',
      eventType: 'ERROR',
      statusCode,
      chunk: null,
      retryAfterSeconds,
      errorCode,
      errorMessage: errorCode,
    },
  ];
}
