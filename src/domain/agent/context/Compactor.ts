/**
 * @file src/domain/agent/context/Compactor.ts
 * @brief 先做确定性微压缩，仍超预算时再生成锚定增量摘要。
 */

import type { AgentMessage } from '../../../types/agent';
import { estimateTokens, type TokenCoefficients } from '../../../utils/tokens';
import { createId, nowIso } from '../../../utils/ids';

/**
 * @brief 上下文水位。取模型窗口的 75% 与 48000 的较小值。
 * @param contextWindowTokens 模型窗口。
 * @returns 触发压缩的 Token 阈值。
 */
export function triggerThreshold(contextWindowTokens: number): number {
  return Math.min(contextWindowTokens * 0.75, 48_000);
}

/**
 * @brief 保留最近两个用户回合，并保留最近四次工具原文。
 * @param messages 消息列表。
 * @returns 微压缩后的副本。
 */
export function microCompact(messages: readonly AgentMessage[]): AgentMessage[] {
  const userIndexes = messages.flatMap((message, index) => (message.role === 'user' ? [index] : []));
  const verbatimFrom = userIndexes.length <= 2 ? 0 : userIndexes[userIndexes.length - 2];
  const toolIndexes = messages.flatMap((message, index) => (message.role === 'tool' ? [index] : []));
  const protectedTools = new Set(toolIndexes.slice(-4));
  return messages.map((message, index) => {
    if (message.role !== 'tool' || index >= verbatimFrom || protectedTools.has(index)) {
      return message;
    }
    if (message.content.length <= 300) {
      return message;
    }
    const archived = message.archiveLine ?? `[已归档证据] ${message.toolName ?? 'tool'}: ${message.content.slice(0, 180)}`;
    return { ...message, content: archived };
  });
}

/**
 * @brief 估算系统提示、工具定义和消息的 Token。
 * @param parts 文本片段。
 * @param coefficients 估算系数。
 * @returns Token 估算值。
 */
export function estimateParts(parts: readonly string[], coefficients?: TokenCoefficients): number {
  return parts.reduce((sum, part) => sum + estimateTokens(part, coefficients), 0);
}

/**
 * @brief 让轻量模型合并早期对话，固定四个章节，避免反复全量重写丢失线索。
 * @param earlyMessages 尾部窗口之前的消息。
 * @param previousSummary 已有锚定摘要。
 * @param summarize 摘要函数，由 fastProfile 提供。
 * @returns 新的锚定摘要。
 */
export async function anchoredSummarize(
  earlyMessages: readonly AgentMessage[],
  previousSummary: string | undefined,
  summarize: (prompt: string) => Promise<string>,
): Promise<string> {
  const transcript = earlyMessages
    .map(message => `${message.role}: ${message.content}`)
    .join('\n')
    .slice(0, 12000);
  const prompt = [
    '请把早期排障对话合并成一份锚定摘要，只输出这四个章节：',
    '排查目标',
    '已证实环境事实',
    '已排除假设',
    '待验证线索',
    previousSummary ? `已有摘要：\n${previousSummary}` : '已有摘要：无',
    '早期对话：',
    transcript,
  ].join('\n');
  const summary = (await summarize(prompt)).trim();
  return summary.length > 0 ? summary : previousSummary ?? '排查目标\n待补充';
}

/**
 * @brief 用锚定摘要替换早期消息，保留尾部原文。
 * @param messages 已微压缩的消息。
 * @param summary 锚定摘要。
 * @returns 替换后的消息。
 */
export function applyAnchoredSummary(messages: readonly AgentMessage[], summary: string): AgentMessage[] {
  const userIndexes = messages.flatMap((message, index) => (message.role === 'user' ? [index] : []));
  const verbatimFrom = userIndexes.length <= 2 ? messages.length : userIndexes[userIndexes.length - 2];
  const anchor: AgentMessage = {
    id: createId('anchor'),
    role: 'user',
    content: `<anchored_summary>\n${summary}\n</anchored_summary>`,
    createdAtIso: nowIso(),
  };
  return [anchor, ...messages.slice(verbatimFrom)];
}
