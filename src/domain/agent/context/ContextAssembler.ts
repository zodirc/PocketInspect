/**
 * @file src/domain/agent/context/ContextAssembler.ts
 * @brief 切分静态缓存前缀与动态会话块，并在出站前脱敏。
 */

import type { DiagnosticToolRegistry } from '../../capabilities/tools/DiagnosticToolRegistry';
import type { DeviceNote } from '../../capabilities/tools/toolDeps';
import type { AgentMessage, DiagnosticSession } from '../../../types/agent';
import type { LlmToolSchema, UnifiedMessage } from '../../../types/llm';
import { estimateTokens, type TokenCoefficients } from '../../../utils/tokens';
import { PrivacySanitizer } from '../privacy/PrivacySanitizer';
import { applyAnchoredSummary, anchoredSummarize, estimateParts, microCompact, triggerThreshold } from './Compactor';
import { repairOrphanedToolCalls } from './repair';
import { buildStaticSystemPrompt } from './StaticPromptBuilder';

/**
 * @brief 准备好的模型请求。静态部分跨回合保持字节一致。
 */
export interface PreparedModelRequest {
  staticSystem: string;
  tools: LlmToolSchema[];
  messages: UnifiedMessage[];
  estimatedTokens: number;
}

/**
 * @brief 组装模型请求。
 */
export class ContextAssembler {
  readonly staticSystem: string;
  private readonly stableTools: LlmToolSchema[];

  /**
   * @brief 固化静态提示与按字母序排列的工具定义。
   * @param registry 工具注册表。
   */
  constructor(registry: DiagnosticToolRegistry) {
    this.staticSystem = buildStaticSystemPrompt();
    this.stableTools = registry.toolSchemas();
  }

  /**
   * @brief 组装一轮请求。动态状态只进入 session_context，不改系统提示。
   * @param session 会话。
   * @param sanitizer 会话级脱敏器。
   * @param notes 设备备忘。
   * @param baselineLine 基线摘要。
   * @param coefficients Token 系数。
   * @param toolFilter 可选工具名白名单。
   * @returns 模型请求。
   */
  prepare(
    session: DiagnosticSession,
    sanitizer: PrivacySanitizer,
    notes: readonly DeviceNote[],
    baselineLine: string,
    coefficients?: TokenCoefficients,
    toolFilter?: ReadonlySet<string>,
  ): PreparedModelRequest {
    const tools = toolFilter ? this.stableTools.filter(tool => toolFilter.has(tool.name)) : this.stableTools;
    const repaired = microCompact(repairOrphanedToolCalls(session.messages));
    const dynamic = this.dynamicBlock(session, sanitizer, notes, baselineLine);
    const history = repaired.map(message => this.toUnified(message, sanitizer, session));
    const messages: UnifiedMessage[] = [
      { role: 'system', content: this.staticSystem, cacheBreakpoint: true },
      { role: 'user', content: dynamic },
      ...history,
    ];
    const estimatedTokens = estimateParts(
      [this.staticSystem, JSON.stringify(tools), ...messages.map(message => message.content)],
      coefficients,
    );
    return { staticSystem: this.staticSystem, tools, messages, estimatedTokens };
  }

  /**
   * @brief 当微压缩后仍超预算时，生成锚定摘要并写回会话。未超预算时不改原消息。
   * @param session 会话。
   * @param contextWindowTokens 模型窗口。
   * @param summarize 摘要函数。
   * @param coefficients Token 系数。
   * @param force 上下文超限时强制摘要。
   * @returns 是否执行了摘要。
   */
  async compactIfNeeded(
    session: DiagnosticSession,
    contextWindowTokens: number,
    summarize: (prompt: string) => Promise<string>,
    coefficients?: TokenCoefficients,
    force = false,
  ): Promise<boolean> {
    const compacted = microCompact(repairOrphanedToolCalls(session.messages));
    const estimate = estimateTokens(compacted.map(message => message.content).join('\n'), coefficients);
    if (!force && estimate <= triggerThreshold(contextWindowTokens)) {
      return false;
    }
    const userIndexes = compacted.flatMap((message, index) => (message.role === 'user' ? [index] : []));
    const verbatimFrom = userIndexes.length <= 2 ? compacted.length : userIndexes[userIndexes.length - 2];
    const summary = await anchoredSummarize(compacted.slice(0, verbatimFrom), session.anchoredSummary, summarize);
    session.anchoredSummary = summary;
    session.messages = applyAnchoredSummary(compacted, summary);
    return true;
  }

  /**
   * @brief 构造动态会话块。
   * @param session 会话。
   * @param sanitizer 脱敏器。
   * @param notes 备忘。
   * @param baselineLine 基线摘要。
   * @returns 动态文本。
   */
  private dynamicBlock(
    session: DiagnosticSession,
    sanitizer: PrivacySanitizer,
    notes: readonly DeviceNote[],
    baselineLine: string,
  ): string {
    const device = session.baselineFacts?.device;
    const network = session.baselineFacts?.network;
    const platform = device ? `${device.platform} ${device.osVersion} / ${device.modelName}` : '未知设备';
    const online = network ? `Offline=${!network.isConnected}` : 'Offline=unknown';
    const vpn = network?.isVpnActive.value === true ? 'VPN=true' : 'VPN=false';
    const noteBlock = notes.map(note => `- ${note.text}`).join('\n') || '无';
    const raw = [
      '<session_context>',
      platform,
      `${online} / ${vpn}`,
      baselineLine,
      session.baselineSummary ? `快照摘要：${session.baselineSummary}` : '',
      session.focusRuleId ? `焦点规则：${session.focusRuleId}` : '',
      '<device_notes>',
      noteBlock,
      '</device_notes>',
      '</session_context>',
    ]
      .filter(line => line.length > 0)
      .join('\n');
    return sanitizer.sanitize(raw, { selfAddresses: network?.interfaceAddresses ?? [] });
  }

  /**
   * @brief 把会话消息转成统一消息，并脱敏工具正文。
   * @param message 会话消息。
   * @param sanitizer 脱敏器。
   * @param session 会话，用于识别本机地址。
   * @returns 统一消息。
   */
  private toUnified(message: AgentMessage, sanitizer: PrivacySanitizer, session: DiagnosticSession): UnifiedMessage {
    const selfAddresses = session.baselineFacts?.network.interfaceAddresses ?? [];
    const content = sanitizer.sanitize(message.content, { selfAddresses });
    if (message.role === 'assistant') {
      return { role: 'assistant', content, thinking: message.thinking, toolCalls: message.toolCalls };
    }
    if (message.role === 'tool') {
      return {
        role: 'tool',
        toolCallId: message.toolCallId ?? '',
        name: message.toolName,
        content,
        isError: message.isError,
      };
    }
    return { role: 'user', content };
  }
}
