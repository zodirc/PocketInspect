/**
 * @file src/domain/agent/context/repair.ts
 * @brief 为缺失工具结果补上中断占位，避免协议 400。
 */

import type { AgentMessage } from '../../../types/agent';
import { createId, nowIso } from '../../../utils/ids';

/**
 * @brief 中断占位文案。服务商要求每个 tool_use 都有配对结果。
 */
export const INTERRUPTED_TOOL_CONTENT = 'INTERRUPTED: 上一轮执行被用户中止或系统中断';

/**
 * @brief 扫描助手消息并补齐尚未回答的工具调用。
 * @param messages 原始消息。
 * @returns 修复后的消息副本。
 */
export function repairOrphanedToolCalls(messages: readonly AgentMessage[]): AgentMessage[] {
  const output: AgentMessage[] = [];
  let index = 0;
  while (index < messages.length) {
    const message = messages[index];
    output.push(message);
    index += 1;
    if (message.role !== 'assistant' || !message.toolCalls?.length) {
      continue;
    }
    const paired: AgentMessage[] = [];
    while (index < messages.length && messages[index].role === 'tool') {
      paired.push(messages[index]);
      index += 1;
    }
    for (const call of message.toolCalls) {
      const found = paired.find(item => item.toolCallId === call.id);
      output.push(found ?? interruptedToolMessage(call.id, call.name));
    }
  }
  return output;
}

/**
 * @brief 构造一条中断工具消息。
 * @param toolCallId 工具调用标识。
 * @param toolName 工具名。
 * @returns 工具消息。
 */
function interruptedToolMessage(toolCallId: string, toolName: string): AgentMessage {
  return {
    id: createId('orphan'),
    role: 'tool',
    toolCallId,
    toolName,
    isError: true,
    content: INTERRUPTED_TOOL_CONTENT,
    createdAtIso: nowIso(),
  };
}
