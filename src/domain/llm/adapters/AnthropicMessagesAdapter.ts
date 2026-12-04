/**
 * @file src/domain/llm/adapters/AnthropicMessagesAdapter.ts
 * @brief Anthropic Messages 流式事件、工具 JSON 增量与缓存断点。
 */

import type { UnifiedMessage, UnifiedToolCall } from '../../../types/llm';
import type { SseEvent } from '../SseFrameParser';
import { emptyTurn, joinUrl, type AdapterInput, type ProtocolAdapter, type StreamAccumulator } from './types';

/**
 * @brief Anthropic Messages 适配器。
 */
export class AnthropicMessagesAdapter implements ProtocolAdapter {
  /**
   * @brief 构造 Messages 请求，并在静态系统块末尾打上临时缓存断点。
   * @param input 统一输入。
   * @returns 线请求。
   */
  build(input: AdapterInput) {
    const system = input.messages.filter(message => message.role === 'system');
    const dialog = input.messages.filter(message => message.role !== 'system');
    const systemBlocks = system.map((message, index) => {
      const block: Record<string, unknown> = { type: 'text', text: message.content };
      if (index === system.length - 1) {
        block.cache_control = { type: 'ephemeral' };
      }
      return block;
    });
    const tools = input.tools.map((tool, index) => {
      const entry: Record<string, unknown> = {
        name: tool.name,
        description: tool.description,
        input_schema: tool.parameters,
      };
      if (index === input.tools.length - 1) {
        entry.cache_control = { type: 'ephemeral' };
      }
      return entry;
    });
    const body: Record<string, unknown> = {
      model: input.profile.modelId,
      max_tokens: input.maxOutputTokens,
      stream: true,
      system: systemBlocks,
      messages: groupAnthropicMessages(dialog),
    };
    if (tools.length > 0) {
      body.tools = tools;
    }
    return {
      endpointUrl: joinUrl(input.profile.baseUrl, 'messages'),
      authHeaderName: 'x-api-key',
      authSchemePrefix: '',
      extraHeaders: {
        'anthropic-version': '2023-06-01',
        ...(input.profile.extraHeaders ?? {}),
      },
      body,
    };
  }

  /**
   * @brief 创建增量累加器。
   * @returns 累加器。
   */
  createAccumulator(): StreamAccumulator {
    return new AnthropicAccumulator();
  }
}

/**
 * @brief 把连续的工具结果合并为一条 user 消息，满足 Messages 协议。
 * @param messages 不含 system 的消息。
 * @returns Anthropic 消息数组。
 */
function groupAnthropicMessages(messages: UnifiedMessage[]): Array<Record<string, unknown>> {
  const grouped: Array<Record<string, unknown>> = [];
  for (const message of messages) {
    if (message.role === 'tool') {
      const block = {
        type: 'tool_result',
        tool_use_id: message.toolCallId,
        content: message.content,
        is_error: Boolean(message.isError),
      };
      const last = grouped[grouped.length - 1];
      if (last && last.role === 'user' && Array.isArray(last.content)) {
        (last.content as unknown[]).push(block);
      } else {
        grouped.push({ role: 'user', content: [block] });
      }
      continue;
    }
    if (message.role === 'assistant') {
      const content: unknown[] = [];
      if (message.thinking) {
        content.push({ type: 'thinking', thinking: message.thinking });
      }
      if (message.content) {
        content.push({ type: 'text', text: message.content });
      }
      for (const call of message.toolCalls ?? []) {
        content.push({
          type: 'tool_use',
          id: call.id,
          name: call.name,
          input: safeParse(call.argumentsJson),
        });
      }
      grouped.push({ role: 'assistant', content });
      continue;
    }
    grouped.push({ role: 'user', content: message.content });
  }
  return grouped;
}

/**
 * @brief Anthropic 事件累加器。
 */
class AnthropicAccumulator implements StreamAccumulator {
  private readonly turn = emptyTurn();
  private readonly blocks = new Map<number, { type: string; id: string; name: string; json: string }>();

  /**
   * @brief 消化 content_block 与 message_delta 事件。
   * @param event SSE 事件。
   * @returns 增量。
   */
  push(event: SseEvent) {
    const payload = safeParse(event.data) as Record<string, unknown>;
    if (!payload || payload.type === 'ping') {
      return [];
    }
    if (payload.type === 'content_block_start') {
      const index = Number(payload.index ?? 0);
      const block = (payload.content_block ?? {}) as Record<string, unknown>;
      this.blocks.set(index, {
        type: String(block.type ?? 'text'),
        id: String(block.id ?? ''),
        name: String(block.name ?? ''),
        json: '',
      });
      return [];
    }
    if (payload.type === 'content_block_delta') {
      const index = Number(payload.index ?? 0);
      const delta = (payload.delta ?? {}) as Record<string, unknown>;
      const block = this.blocks.get(index);
      if (delta.type === 'text_delta' && typeof delta.text === 'string') {
        this.turn.text += delta.text;
        return [{ kind: 'text' as const, text: delta.text }];
      }
      if ((delta.type === 'thinking_delta' || delta.type === 'signature_delta') && typeof delta.thinking === 'string') {
        this.turn.thinking += delta.thinking;
        return [{ kind: 'thinking' as const, text: delta.thinking }];
      }
      if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string' && block) {
        block.json += delta.partial_json;
        return [{ kind: 'tool_call' as const, text: delta.partial_json, toolCallIndex: index, toolName: block.name, toolCallId: block.id }];
      }
    }
    if (payload.type === 'message_delta') {
      const usage = (payload.usage ?? {}) as { input_tokens?: number; output_tokens?: number };
      this.turn.usage.inputTokens = usage.input_tokens ?? this.turn.usage.inputTokens;
      this.turn.usage.outputTokens = usage.output_tokens ?? this.turn.usage.outputTokens;
      const stop = (payload.delta as { stop_reason?: string } | undefined)?.stop_reason;
      if (stop === 'tool_use') {
        this.turn.stopReason = 'tool_use';
      } else if (stop === 'max_tokens') {
        this.turn.stopReason = 'length';
      }
    }
    if (payload.type === 'message_start') {
      const usage = ((payload.message as { usage?: { input_tokens?: number } } | undefined)?.usage) ?? {};
      this.turn.usage.inputTokens = usage.input_tokens ?? this.turn.usage.inputTokens;
    }
    if (payload.type === 'error') {
      this.turn.stopReason = 'error';
    }
    return [];
  }

  /**
   * @brief 输出拼接完成的工具调用。
   * @returns 回合结果。
   */
  finish() {
    const calls: UnifiedToolCall[] = [];
    for (const block of this.blocks.values()) {
      if (block.type === 'tool_use' && block.name) {
        calls.push({ id: block.id, name: block.name, argumentsJson: block.json || '{}' });
      }
    }
    this.turn.toolCalls = calls;
    if (calls.length > 0) {
      this.turn.stopReason = 'tool_use';
    }
    return this.turn;
  }
}

/**
 * @brief 宽松解析 JSON 对象。
 * @param text 文本。
 * @returns 对象；失败时返回空对象。
 */
function safeParse(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return {};
  }
}
