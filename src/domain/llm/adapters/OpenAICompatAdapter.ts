/**
 * @file src/domain/llm/adapters/OpenAICompatAdapter.ts
 * @brief OpenAI 兼容 Chat Completions 的请求构造与流式工具调用拼接。
 */

import type { UnifiedToolCall } from '../../../types/llm';
import type { SseEvent } from '../SseFrameParser';
import { emptyTurn, joinUrl, type AdapterInput, type ProtocolAdapter, type StreamAccumulator } from './types';

/**
 * @brief OpenAI 兼容协议适配器。
 */
export class OpenAICompatAdapter implements ProtocolAdapter {
  /**
   * @brief 构造流式 Chat Completions 请求。静态 system 与 tools 中不含时间戳。
   * @param input 统一输入。
   * @returns 线请求。
   */
  build(input: AdapterInput) {
    const body: Record<string, unknown> = {
      model: input.profile.modelId,
      stream: true,
      stream_options: { include_usage: true },
      messages: input.messages.map(toOpenAiMessage),
      max_tokens: input.maxOutputTokens,
    };
    if (input.tools.length > 0) {
      body.tools = input.tools.map(tool => ({
        type: 'function',
        function: { name: tool.name, description: tool.description, parameters: tool.parameters },
      }));
    }
    return {
      endpointUrl: joinUrl(input.profile.baseUrl, 'chat/completions'),
      authHeaderName: 'Authorization',
      authSchemePrefix: 'Bearer ',
      extraHeaders: { ...(input.profile.extraHeaders ?? {}) },
      body,
    };
  }

  /**
   * @brief 创建增量累加器。
   * @returns 累加器。
   */
  createAccumulator(): StreamAccumulator {
    return new OpenAiAccumulator();
  }
}

/**
 * @brief 把统一消息转成 OpenAI 消息。
 * @param message 统一消息。
 * @returns OpenAI 消息。
 */
function toOpenAiMessage(message: AdapterInput['messages'][number]): Record<string, unknown> {
  if (message.role === 'tool') {
    return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
  }
  if (message.role === 'assistant') {
    const payload: Record<string, unknown> = { role: 'assistant', content: message.content || null };
    if (message.toolCalls?.length) {
      payload.tool_calls = message.toolCalls.map(call => ({
        id: call.id,
        type: 'function',
        function: { name: call.name, arguments: call.argumentsJson },
      }));
    }
    return payload;
  }
  return { role: message.role, content: message.content };
}

/**
 * @brief OpenAI 流式累加器。
 */
class OpenAiAccumulator implements StreamAccumulator {
  private readonly turn = emptyTurn();
  private readonly calls = new Map<number, UnifiedToolCall>();

  /**
   * @brief 消化一个 SSE 事件。
   * @param event SSE 事件。
   * @returns 增量。
   */
  push(event: SseEvent): ReturnType<StreamAccumulator['push']> {
    if (event.data === '[DONE]') {
      this.turn.stopReason = this.turn.toolCalls.length > 0 ? 'tool_use' : 'end';
      return [];
    }
    const payload = parseJson(event.data);
    if (!payload) {
      return [];
    }
    const usage = payload.usage as { prompt_tokens?: number; completion_tokens?: number } | undefined;
    if (usage) {
      this.turn.usage.inputTokens = usage.prompt_tokens ?? this.turn.usage.inputTokens;
      this.turn.usage.outputTokens = usage.completion_tokens ?? this.turn.usage.outputTokens;
    }
    const choice = (payload.choices as Array<Record<string, unknown>> | undefined)?.[0];
    if (!choice) {
      return [];
    }
    const delta = (choice.delta ?? {}) as Record<string, unknown>;
    const deltas = [];
    const reasoning = (delta.reasoning_content ?? delta.reasoning) as string | undefined;
    if (reasoning) {
      this.turn.thinking += reasoning;
      deltas.push({ kind: 'thinking' as const, text: reasoning });
    }
    if (typeof delta.content === 'string' && delta.content.length > 0) {
      this.turn.text += delta.content;
      deltas.push({ kind: 'text' as const, text: delta.content });
    }
    const toolDeltas = delta.tool_calls as Array<Record<string, unknown>> | undefined;
    for (const toolDelta of toolDeltas ?? []) {
      const index = Number(toolDelta.index ?? 0);
      const current = this.calls.get(index) ?? { id: '', name: '', argumentsJson: '' };
      if (typeof toolDelta.id === 'string') {
        current.id = toolDelta.id;
      }
      const fn = toolDelta.function as { name?: string; arguments?: string } | undefined;
      if (fn?.name) {
        current.name += fn.name;
      }
      if (fn?.arguments) {
        current.argumentsJson += fn.arguments;
      }
      this.calls.set(index, current);
      deltas.push({
        kind: 'tool_call' as const,
        text: fn?.arguments ?? '',
        toolCallIndex: index,
        toolName: current.name,
        toolCallId: current.id,
      });
    }
    if (choice.finish_reason === 'tool_calls') {
      this.turn.stopReason = 'tool_use';
    } else if (choice.finish_reason === 'length') {
      this.turn.stopReason = 'length';
    }
    return deltas;
  }

  /**
   * @brief 结束并按索引输出工具调用。
   * @returns 回合结果。
   */
  finish() {
    this.turn.toolCalls = [...this.calls.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, call]) => call)
      .filter(call => call.name.length > 0);
    if (this.turn.toolCalls.length > 0) {
      this.turn.stopReason = 'tool_use';
    }
    return this.turn;
  }
}

/**
 * @brief 解析 JSON，失败时返回空。
 * @param text JSON 文本。
 * @returns 对象或空。
 */
function parseJson(text: string): Record<string, unknown> | null {
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}
