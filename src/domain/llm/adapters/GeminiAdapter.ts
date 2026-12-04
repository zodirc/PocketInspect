/**
 * @file src/domain/llm/adapters/GeminiAdapter.ts
 * @brief Gemini streamGenerateContent SSE 与函数调用双向映射。
 */

import type { UnifiedMessage } from '../../../types/llm';
import type { SseEvent } from '../SseFrameParser';
import { emptyTurn, joinUrl, type AdapterInput, type ProtocolAdapter, type StreamAccumulator } from './types';

/**
 * @brief Gemini 协议适配器。
 */
export class GeminiAdapter implements ProtocolAdapter {
  /**
   * @brief 构造 streamGenerateContent 请求。
   * @param input 统一输入。
   * @returns 线请求。
   */
  build(input: AdapterInput) {
    const system = input.messages.filter(message => message.role === 'system').map(message => message.content).join('\n\n');
    const body: Record<string, unknown> = {
      contents: toGeminiContents(input.messages.filter(message => message.role !== 'system')),
      generationConfig: { maxOutputTokens: input.maxOutputTokens },
    };
    if (system) {
      body.systemInstruction = { parts: [{ text: system }] };
    }
    if (input.tools.length > 0) {
      body.tools = [
        {
          functionDeclarations: input.tools.map(tool => ({
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
          })),
        },
      ];
    }
    const modelPath = `models/${encodeURIComponent(input.profile.modelId)}:streamGenerateContent?alt=sse`;
    return {
      endpointUrl: joinUrl(input.profile.baseUrl, modelPath),
      authHeaderName: 'x-goog-api-key',
      authSchemePrefix: '',
      extraHeaders: { ...(input.profile.extraHeaders ?? {}) },
      body,
    };
  }

  /**
   * @brief 创建增量累加器。
   * @returns 累加器。
   */
  createAccumulator(): StreamAccumulator {
    return new GeminiAccumulator();
  }
}

/**
 * @brief 把统一消息转成 Gemini contents。工具结果使用 functionResponse。
 * @param messages 对话消息。
 * @returns contents 数组。
 */
function toGeminiContents(messages: UnifiedMessage[]): Array<Record<string, unknown>> {
  const contents: Array<Record<string, unknown>> = [];
  for (const message of messages) {
    if (message.role === 'tool') {
      const part = {
        functionResponse: {
          name: message.name ?? 'tool',
          response: { content: message.content, isError: Boolean(message.isError) },
        },
      };
      const last = contents[contents.length - 1];
      if (last && last.role === 'user') {
        (last.parts as unknown[]).push(part);
      } else {
        contents.push({ role: 'user', parts: [part] });
      }
      continue;
    }
    if (message.role === 'assistant') {
      const parts: unknown[] = [];
      if (message.thinking) {
        parts.push({ text: message.thinking, thought: true });
      }
      if (message.content) {
        parts.push({ text: message.content });
      }
      for (const call of message.toolCalls ?? []) {
        parts.push({ functionCall: { name: call.name, args: safeObject(call.argumentsJson) } });
      }
      contents.push({ role: 'model', parts });
      continue;
    }
    contents.push({ role: 'user', parts: [{ text: message.content }] });
  }
  return contents;
}

/**
 * @brief Gemini 响应累加器。
 */
class GeminiAccumulator implements StreamAccumulator {
  private readonly turn = emptyTurn();
  private toolIndex = 0;

  /**
   * @brief 消化一个候选增量。
   * @param event SSE 事件。
   * @returns 增量。
   */
  push(event: SseEvent) {
    const payload = safeObject(event.data);
    const usage = payload.usageMetadata as { promptTokenCount?: number; candidatesTokenCount?: number } | undefined;
    if (usage) {
      this.turn.usage.inputTokens = usage.promptTokenCount ?? this.turn.usage.inputTokens;
      this.turn.usage.outputTokens = usage.candidatesTokenCount ?? this.turn.usage.outputTokens;
    }
    const parts = (((payload.candidates as Array<Record<string, unknown>> | undefined)?.[0]?.content as
      | { parts?: Array<Record<string, unknown>> }
      | undefined)?.parts) ?? [];
    const deltas = [];
    for (const part of parts) {
      if (part.thought === true && typeof part.text === 'string') {
        this.turn.thinking += part.text;
        deltas.push({ kind: 'thinking' as const, text: part.text });
        continue;
      }
      if (typeof part.text === 'string') {
        this.turn.text += part.text;
        deltas.push({ kind: 'text' as const, text: part.text });
      }
      const call = part.functionCall as { name?: string; args?: unknown } | undefined;
      if (call?.name) {
        const args = JSON.stringify(call.args ?? {});
        const id = `gem_${this.toolIndex}_${call.name}`;
        this.turn.toolCalls.push({ id, name: call.name, argumentsJson: args });
        deltas.push({ kind: 'tool_call' as const, text: args, toolCallIndex: this.toolIndex, toolName: call.name, toolCallId: id });
        this.toolIndex += 1;
      }
    }
    return deltas;
  }

  /**
   * @brief 返回累计结果。
   * @returns 回合结果。
   */
  finish() {
    if (this.turn.toolCalls.length > 0) {
      this.turn.stopReason = 'tool_use';
    }
    return this.turn;
  }
}

/**
 * @brief 解析 JSON 对象，失败时返回空对象。
 * @param text 文本。
 * @returns 对象。
 */
function safeObject(text: string): Record<string, unknown> {
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
