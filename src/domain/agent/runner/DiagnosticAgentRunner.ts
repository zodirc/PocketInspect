/**
 * @file src/domain/agent/runner/DiagnosticAgentRunner.ts
 * @brief 事件驱动的排障主循环：预算、审批、并发工具与离线短路。
 */

import type { DiagnosticToolRegistry } from '../../capabilities/tools/DiagnosticToolRegistry';
import type { ToolSessionView } from '../../capabilities/tools/toolDeps';
import { AgentErrorCodes, diagnosticError } from '../../../types/errors';
import type {
  AgentMessage,
  ApprovalDecision,
  DiagnosticSession,
  PendingApproval,
  ToolUiArtifact,
  UsageBudget,
} from '../../../types/agent';
import type { ModelRoutingConfig, StreamDelta } from '../../../types/llm';
import type { InspectionFacts } from '../../../types/snapshot';
import { createId, nowIso } from '../../../utils/ids';
import { calibrateCoefficients, DEFAULT_TOKEN_COEFFICIENTS, type TokenCoefficients } from '../../../utils/tokens';
import { ContextAssembler } from '../context/ContextAssembler';
import { DiagnosticMemoryManager } from '../memory/DiagnosticMemoryManager';
import { PrivacySanitizer } from '../privacy/PrivacySanitizer';
import { LlmClientError } from '../../llm/LlmClientError';
import { resolveFastProfile, UnifiedLlmClient } from '../../llm/UnifiedLlmClient';
import { parseConclusion } from './conclusion';
import { DOOM_LOOP_MESSAGE, DoomLoopGuard } from './DoomLoopGuard';
import { dispatchToolBatch, parseToolArguments, type PlannedToolCall } from './ToolDispatcher';

/**
 * @brief 主动探测工具。临近预算上限时从模型可见列表中移除。
 */
const PROBE_TOOLS = new Set(['resolve_dns', 'probe_tcp_connectivity', 'probe_http_timing']);

/**
 * @brief 默认单次排障预算。
 */
export const DEFAULT_BUDGET: UsageBudget = { maxIterations: 10, maxSessionTokens: 80_000 };

/**
 * @brief 运行器依赖。审批与在线状态由界面层注入。
 */
export interface AgentRunnerDeps {
  registry: DiagnosticToolRegistry;
  llm: UnifiedLlmClient;
  memory: DiagnosticMemoryManager;
  routing: ModelRoutingConfig;
  sessionBridge: { current: ToolSessionView };
  budget?: UsageBudget;
  requestApproval: (pending: PendingApproval[], session: DiagnosticSession) => Promise<ApprovalDecision[]>;
  isOnline: () => boolean;
  onPhase?: (session: DiagnosticSession) => void;
  onDelta?: (delta: StreamDelta) => void;
  onSpan?: (span: { name: string; durationMs: number; ok: boolean; errorCode: string | null }) => void;
  onToolBatch?: (names: string[]) => void;
}

/**
 * @brief 诊断代理运行器。
 */
export class DiagnosticAgentRunner {
  private readonly assembler: ContextAssembler;
  private readonly budget: UsageBudget;
  private readonly sanitizers = new Map<string, PrivacySanitizer>();
  private readonly loops = new Map<string, DoomLoopGuard>();
  private readonly coefficients = new Map<string, TokenCoefficients>();
  private readonly aborters = new Map<string, AbortController>();
  private readonly live = new Map<string, DiagnosticSession>();
  private readonly turnToken = new Map<string, object>();
  private readonly superseded = new WeakSet<DiagnosticSession>();

  /**
   * @brief 创建运行器。
   * @param deps 模型、工具、记忆与界面回调。
   */
  constructor(private readonly deps: AgentRunnerDeps) {
    this.assembler = new ContextAssembler(deps.registry);
    this.budget = deps.budget ?? DEFAULT_BUDGET;
  }

  /**
   * @brief 打开一条新会话。60 秒内的基线摘要可直接作为首轮上下文。
   * @param input 标题、用户意图与可选快照。
   * @returns 新会话。
   */
  createSession(input: {
    title: string;
    userIntent?: string;
    baselineFacts?: InspectionFacts;
    baselineSummary?: string;
    focusRuleId?: string;
    baselineCapturedAtMs?: number;
  }): DiagnosticSession {
    const fresh = input.baselineCapturedAtMs === undefined || Date.now() - input.baselineCapturedAtMs <= 60_000;
    const session: DiagnosticSession = {
      id: createId('ses'),
      title: input.title,
      phase: 'IDLE',
      messages: [],
      artifacts: {},
      plan: [],
      grants: [],
      pendingSteer: [],
      pendingApprovals: [],
      baselineFacts: fresh ? input.baselineFacts : undefined,
      baselineSummary: fresh ? input.baselineSummary : undefined,
      focusRuleId: input.focusRuleId,
      usage: { inputTokens: 0, outputTokens: 0 },
      iteration: 0,
      interrupted: false,
      createdAtIso: nowIso(),
      updatedAtIso: nowIso(),
    };
    if (input.userIntent) {
      session.messages.push(userMessage(input.userIntent));
    }
    this.sanitizers.set(session.id, new PrivacySanitizer());
    this.loops.set(session.id, new DoomLoopGuard());
    return session;
  }

  /**
   * @brief 把已落盘的会话接回运行器，重建脱敏映射和死循环计数。
   * @param session 从本地读出的会话。
   */
  restoreSession(session: DiagnosticSession): void {
    const sanitizer = new PrivacySanitizer();
    const selfAddresses = session.baselineFacts?.network.interfaceAddresses ?? [];
    for (const address of selfAddresses) {
      sanitizer.maskIpv4(address, { selfAddresses });
    }
    this.sanitizers.set(session.id, sanitizer);
    const guard = new DoomLoopGuard();
    guard.replay(
      session.messages.flatMap(message =>
        message.role === 'assistant' && message.toolCalls
          ? message.toolCalls.map(call => ({ name: call.name, argumentsJson: call.argumentsJson }))
          : [],
      ),
    );
    this.loops.set(session.id, guard);
  }

  /**
   * @brief 追加一条用户消息并运行，直到结论、审批交还或失败。
   * @param session 会话。
   * @param userIntent 本轮用户意图。传入空字符串表示延续已有消息。
   * @returns 更新后的会话。
   */
  async runTurn(session: DiagnosticSession, userIntent?: string): Promise<DiagnosticSession> {
    if (session.pendingSteer.length > 0) {
      this.drainSteer(session);
    }
    if (userIntent) {
      session.messages.push(userMessage(userIntent));
    }
    const token = {};
    const previous = this.live.get(session.id);
    if (previous && previous !== session) {
      this.superseded.add(previous);
    }
    const controller = new AbortController();
    this.turnToken.set(session.id, token);
    this.aborters.set(session.id, controller);
    this.live.set(session.id, session);
    try {
      if (!this.deps.isOnline()) {
        return await this.finishOffline(session);
      }
      await this.loop(session, controller.signal);
      return session;
    } finally {
      if (this.turnToken.get(session.id) === token) {
        this.turnToken.delete(session.id);
        this.aborters.delete(session.id);
        this.live.delete(session.id);
      }
    }
  }

  /**
   * @brief 正在被本轮修改的会话。
   * @param sessionId 会话标识。
   * @returns 运行中的对象。没有在跑时为空。
   */
  activeSession(sessionId: string): DiagnosticSession | null {
    return this.live.get(sessionId) ?? null;
  }

  /**
   * @brief 判断这次回调是否仍属于当前轮次。被后一轮替换的对象不再回写界面。
   * @param session 回调里的会话。
   * @returns 仍是当前轮次时为真。
   */
  isCurrent(session: DiagnosticSession): boolean {
    if (this.superseded.has(session)) {
      return false;
    }
    const active = this.live.get(session.id);
    return active === undefined || active === session;
  }

  /**
   * @brief 这一轮是否已被同标识的后一轮替换。
   * @param session runTurn 返回的会话。
   * @returns 已被替换时为真。
   */
  wasSuperseded(session: DiagnosticSession): boolean {
    return this.superseded.has(session);
  }

  /**
   * @brief 在模型流或工具执行期间追加纠偏，当前批次结束后进入下一轮。
   * @param session 会话。界面传入的可能是发布出去的快照。
   * @param text 补充说明。
   */
  steer(session: DiagnosticSession, text: string): void {
    this.current(session).pendingSteer.push(text);
  }

  /**
   * @brief 中止当前流式请求与工具批次。
   * @param session 会话。界面传入的可能是发布出去的快照。
   */
  cancel(session: DiagnosticSession): void {
    const target = this.current(session);
    target.interrupted = true;
    target.phase = 'CANCELLED';
    this.aborters.get(target.id)?.abort();
    this.touch(target);
  }

  /**
   * @brief 主循环。
   * @param session 会话。
   * @param signal 中止信号。
   */
  private async loop(session: DiagnosticSession, signal: AbortSignal): Promise<void> {
    while (session.iteration < this.budget.maxIterations) {
      if (signal.aborted) {
        session.phase = 'CANCELLED';
        this.touch(session);
        return;
      }
      const tokens = session.usage.inputTokens + session.usage.outputTokens;
      if (tokens >= this.budget.maxSessionTokens && session.iteration > 0) {
        session.failure = diagnosticError(AgentErrorCodes.ERR_BUDGET_EXCEEDED, '已达到本次排障的 Token 预算');
        session.phase = 'FAILED';
        this.touch(session);
        return;
      }
      this.setPhase(session, 'PREPARING_CONTEXT');
      const converging = session.iteration >= this.budget.maxIterations - 1;
      if (converging) {
        session.messages.push(userMessage('已接近步骤上限。请只根据已有证据输出根因 json，不要再调用网络探测工具。'));
      }
      try {
        await this.deps.memory.saveSession(session);
        const turn = await this.completeWithOverflowRetry(session, signal, converging);
        session.usage.inputTokens += turn.usage.inputTokens;
        session.usage.outputTokens += turn.usage.outputTokens;
        session.messages.push({
          id: createId('asst'),
          role: 'assistant',
          content: turn.text,
          thinking: turn.thinking,
          toolCalls: turn.toolCalls,
          createdAtIso: nowIso(),
        });
        await this.deps.memory.saveSession(session);
        if (turn.toolCalls.length === 0) {
          if (session.pendingSteer.length > 0) {
            this.drainSteer(session);
            session.iteration += 1;
            await this.deps.memory.saveSession(session);
            continue;
          }
          session.conclusion = parseConclusion(turn.text, Object.keys(session.artifacts), session.artifacts);
          session.phase = 'COMPLETED';
          this.touch(session);
          await this.deps.memory.saveSession(session);
          return;
        }
        const continued = await this.executeCalls(session, turn.toolCalls, signal);
        if (!continued) {
          return;
        }
        this.drainSteer(session);
        session.iteration += 1;
        await this.deps.memory.saveSession(session);
      } catch (error) {
        if (signal.aborted) {
          session.phase = 'CANCELLED';
          this.touch(session);
          return;
        }
        if (error instanceof LlmClientError && error.code === 'ERR_OFFLINE') {
          await this.finishOffline(session, true);
          return;
        }
        const code = error instanceof LlmClientError ? error.code : 'ERR_UNKNOWN';
        const message = error instanceof Error ? error.message : String(error);
        session.failure = diagnosticError(code, message, error instanceof LlmClientError ? error.retryable : false);
        session.phase = 'FAILED';
        this.touch(session);
        await this.deps.memory.saveSession(session);
        return;
      }
    }
    session.failure = diagnosticError(AgentErrorCodes.ERR_BUDGET_EXCEEDED, '已达到最大排障轮次');
    session.phase = 'FAILED';
    this.touch(session);
  }

  /**
   * @brief 调用模型。若返回上下文超限，强制摘要后重试一次。
   * @param session 会话。
   * @param signal 中止信号。
   * @param converging 是否进入收敛轮。
   * @returns 助手回合。
   */
  private async completeWithOverflowRetry(session: DiagnosticSession, signal: AbortSignal, converging: boolean) {
    try {
      return await this.complete(session, signal, converging);
    } catch (error) {
      if (!(error instanceof LlmClientError) || error.code !== AgentErrorCodes.ERR_LLM_CONTEXT_OVERFLOW) {
        throw error;
      }
      await this.assembler.compactIfNeeded(
        session,
        this.deps.routing.primaryProfile.contextWindowTokens,
        prompt => this.summarize(prompt, signal),
        undefined,
        true,
      );
      return this.complete(session, signal, converging);
    }
  }

  /**
   * @brief 组装上下文并流式请求主力模型。
   * @param session 会话。
   * @param signal 中止信号。
   * @param converging 是否移除探测工具。
   * @returns 助手回合。
   */
  private async complete(session: DiagnosticSession, signal: AbortSignal, converging: boolean) {
    const coeffs = this.coefficients.get(session.id) ?? DEFAULT_TOKEN_COEFFICIENTS;
    await this.assembler.compactIfNeeded(
      session,
      this.deps.routing.primaryProfile.contextWindowTokens,
      prompt => this.summarize(prompt, signal),
      coeffs,
    );
    const notes = await this.deps.memory.list();
    const baselineLine = session.baselineFacts
      ? await this.deps.memory.summaryLine(session.baselineFacts.network)
      : '无当前网络基线';
    const probeFilter = converging
      ? new Set(this.deps.registry.list().map(tool => tool.name).filter(name => !PROBE_TOOLS.has(name)))
      : undefined;
    const prepared = this.assembler.prepare(
      session,
      this.sanitizer(session.id),
      notes,
      baselineLine,
      coeffs,
      probeFilter,
    );
    this.setPhase(session, 'STREAMING_MODEL');
    const requestText = prepared.messages.map(message => message.content).join('\n');
    const turn = await this.deps.llm.streamChat({
      profile: this.deps.routing.primaryProfile,
      messages: prepared.messages,
      tools: prepared.tools,
      signal,
      onDelta: delta => this.deps.onDelta?.(delta),
    });
    if (turn.usage.inputTokens > 0) {
      this.coefficients.set(session.id, calibrateCoefficients(requestText, turn.usage.inputTokens, coeffs));
    }
    return turn;
  }

  /**
   * @brief 用轻量槽生成摘要。
   * @param prompt 摘要提示。
   * @param signal 中止信号。
   * @returns 摘要文本。
   */
  private async summarize(prompt: string, signal: AbortSignal): Promise<string> {
    const turn = await this.deps.llm.streamChat({
      profile: resolveFastProfile(this.deps.routing),
      messages: [
        { role: 'system', content: '你只输出排障摘要，不调用工具。' },
        { role: 'user', content: prompt },
      ],
      tools: [],
      signal,
    });
    return turn.text;
  }

  /**
   * @brief 校验、审批并执行一轮工具调用。
   * @param session 会话。
   * @param calls 模型工具调用。
   * @param signal 中止信号。
   * @returns 可以进入下一轮时为真。
   */
  private async executeCalls(
    session: DiagnosticSession,
    calls: Array<{ id: string; name: string; argumentsJson: string }>,
    signal: AbortSignal,
  ): Promise<boolean> {
    const guard = this.loops.get(session.id) ?? new DoomLoopGuard();
    this.loops.set(session.id, guard);
    const grants = new Set(session.grants);
    const planned: PlannedToolCall[] = [];
    const approvals: PendingApproval[] = [];
    for (const call of calls) {
      const args = parseToolArguments(call);
      const loop = guard.inspect(call.name, args);
      if (loop.blocked) {
        this.appendTool(session, call.id, call.name, true, DOOM_LOOP_MESSAGE, AgentErrorCodes.ERR_DOOM_LOOP_STOPPED);
        continue;
      }
      const parsed = this.deps.registry.parseAndAuthorize(call.name, args, grants);
      if (!parsed.ok) {
        this.appendTool(session, call.id, call.name, true, parsed.message, AgentErrorCodes.ERR_TOOL_POLICY_DENIED);
        continue;
      }
      if (parsed.decision.policy === 'DENY') {
        this.appendTool(
          session,
          call.id,
          call.name,
          true,
          parsed.decision.reason ?? '目标被安全策略拒绝',
          AgentErrorCodes.ERR_TOOL_POLICY_DENIED,
        );
        continue;
      }
      if (parsed.decision.policy === 'ASK_USER') {
        approvals.push({
          toolCallId: call.id,
          toolName: call.name,
          grantScopeKey: parsed.decision.grantScopeKey,
          reason: parsed.decision.reason ?? '需要确认探测目标',
          targetLabel: targetLabel(args),
        });
        continue;
      }
      planned.push({ call: { id: call.id, name: call.name, arguments: args }, input: parsed.input });
    }
    if (approvals.length > 0) {
      session.pendingApprovals = approvals;
      this.setPhase(session, 'AWAITING_APPROVAL');
      const decisions = await this.deps.requestApproval(approvals, session);
      if (signal.aborted) {
        session.phase = 'CANCELLED';
        this.touch(session);
        return false;
      }
      for (const approval of approvals) {
        const decision = decisions.find(item => item.toolCallId === approval.toolCallId);
        const call = calls.find(item => item.id === approval.toolCallId);
        if (!call) {
          continue;
        }
        if (!decision?.allow) {
          this.appendTool(
            session,
            call.id,
            call.name,
            true,
            `USER_DECLINED_TARGET: 用户拒绝探测 ${approval.targetLabel}，请跳过该目标，改用公网对比法继续分析`,
            AgentErrorCodes.ERR_TOOL_POLICY_DENIED,
          );
          continue;
        }
        if (decision.rememberScope && approval.grantScopeKey && !session.grants.includes(approval.grantScopeKey)) {
          session.grants.push(approval.grantScopeKey);
        }
        const again = this.deps.registry.parseAndAuthorize(call.name, parseToolArguments(call), new Set(session.grants));
        if (again.ok && again.decision.policy !== 'DENY') {
          planned.push({ call: { id: call.id, name: call.name, arguments: parseToolArguments(call) }, input: again.input });
        }
      }
      session.pendingApprovals = [];
    }
    if (planned.length === 0) {
      this.setPhase(session, 'PREPARING_CONTEXT');
      return true;
    }
    this.bindSession(session);
    this.deps.onToolBatch?.(planned.map(item => item.call.name));
    this.setPhase(session, 'EXECUTING_TOOLS');
    const started = Date.now();
    let outcomes;
    try {
      outcomes = await dispatchToolBatch(this.deps.registry, planned, signal);
      this.deps.onSpan?.({ name: `tool.batch x${Math.min(planned.length, 4)}`, durationMs: Date.now() - started, ok: true, errorCode: null });
    } catch (error) {
      this.deps.onSpan?.({ name: `tool.batch x${Math.min(planned.length, 4)}`, durationMs: Date.now() - started, ok: false, errorCode: 'ERR_UNKNOWN' });
      throw error;
    }
    outcomes.forEach(outcome => {
      const artifactId = createId('art');
      if (outcome.uiArtifactPayload !== undefined) {
        const artifact: ToolUiArtifact = {
          id: artifactId,
          toolName: outcome.toolName,
          toolCallId: outcome.toolCallId,
          title: outcome.toolName,
          payload: outcome.uiArtifactPayload,
          createdAtIso: nowIso(),
        };
        session.artifacts[artifactId] = artifact;
      }
      this.appendTool(
        session,
        outcome.toolCallId,
        outcome.toolName,
        outcome.isError,
        outcome.llmCompactView,
        outcome.errorCode,
        outcome.uiArtifactPayload !== undefined ? artifactId : undefined,
      );
    });
    return !signal.aborted;
  }

  /**
   * @brief 让工具读写当前会话的假设与快照。
   * @param session 会话。
   */
  private bindSession(session: DiagnosticSession): void {
    const view: ToolSessionView = {
      plan: session.plan,
      facts: session.baselineFacts,
    };
    Object.defineProperty(view, 'facts', {
      configurable: true,
      enumerable: true,
      get: () => session.baselineFacts,
      set: (facts: InspectionFacts | undefined) => {
        session.baselineFacts = facts;
      },
    });
    this.deps.sessionBridge.current = view;
  }

  /**
   * @brief 取正在运行的会话。快照和运行器对象分离后，纠偏与取消仍写回原对象。
   * @param session 调用方持有的会话。
   * @returns 本轮 runTurn 正在改的会话，没有在跑时用调用方传入的对象。
   */
  private current(session: DiagnosticSession): DiagnosticSession {
    return this.live.get(session.id) ?? session;
  }

  /**
   * @brief 把排队的纠偏插进消息列表。
   * @param session 会话。
   */
  private drainSteer(session: DiagnosticSession): void {
    for (const text of session.pendingSteer) {
      session.messages.push(userMessage(text));
    }
    session.pendingSteer = [];
  }

  /**
   * @brief 离线时直接给出确定性结论。
   * @param session 会话。
   * @param requested 传输已经发出后才发现离线。
   * @returns 会话。
   */
  private async finishOffline(session: DiagnosticSession, requested = false): Promise<DiagnosticSession> {
    session.conclusion = {
      rootCauseTitle: '设备当前离线',
      confidence: 'HIGH',
      summary: requested
        ? '传输时网络不可达。已保留本地上下文，恢复连接后可以继续，本次不采用未完成的模型输出。'
        : '启动时网络不可达。已保留本地上下文，恢复连接后可以继续云端排障，本次没有发起模型请求。',
      verifiedEvidenceIds: [],
      remediations: [{ step: '关闭飞行模式或重新连接网络后继续追问', scope: 'DEVICE_USER' }],
    };
    session.phase = 'COMPLETED';
    this.touch(session);
    await this.deps.memory.saveSession(session);
    return session;
  }

  /**
   * @brief 追加一条工具消息。
   */
  private appendTool(
    session: DiagnosticSession,
    toolCallId: string,
    toolName: string,
    isError: boolean,
    content: string,
    errorCode?: string,
    artifactRefId?: string,
  ): void {
    session.messages.push({
      id: createId('tool'),
      role: 'tool',
      toolCallId,
      toolName,
      isError,
      content: errorCode && isError ? `${errorCode}: ${content}` : content,
      artifactRefId,
      archiveLine: content.length > 300 ? content.slice(0, 180) : content,
      createdAtIso: nowIso(),
    });
  }

  /**
   * @brief 取得会话脱敏器。
   * @param sessionId 会话标识。
   * @returns 脱敏器。
   */
  private sanitizer(sessionId: string): PrivacySanitizer {
    let found = this.sanitizers.get(sessionId);
    if (!found) {
      found = new PrivacySanitizer();
      this.sanitizers.set(sessionId, found);
    }
    return found;
  }

  /**
   * @brief 更新阶段并通知界面。
   * @param session 会话。
   * @param phase 新阶段。
   */
  private setPhase(session: DiagnosticSession, phase: DiagnosticSession['phase']): void {
    session.phase = phase;
    this.touch(session);
  }

  /**
   * @brief 刷新更新时间并回调。
   * @param session 会话。
   */
  private touch(session: DiagnosticSession): void {
    session.updatedAtIso = nowIso();
    this.deps.onPhase?.(session);
  }
}

/**
 * @brief 构造用户消息。
 * @param content 正文。
 * @returns 消息。
 */
function userMessage(content: string): AgentMessage {
  return { id: createId('user'), role: 'user', content, createdAtIso: nowIso() };
}

/**
 * @brief 从参数里提取可读目标，供审批卡展示。
 * @param args 工具参数。
 * @returns 目标标签。
 */
function targetLabel(args: unknown): string {
  if (!args || typeof args !== 'object') {
    return '未知目标';
  }
  const record = args as Record<string, unknown>;
  if (Array.isArray(record.hosts)) {
    return record.hosts.join(', ');
  }
  if (Array.isArray(record.urls)) {
    return record.urls.join(', ');
  }
  if (Array.isArray(record.targets)) {
    return record.targets
      .map(item => {
        const target = item as { host?: string; port?: number };
        return `${target.host ?? ''}:${target.port ?? ''}`;
      })
      .join(', ');
  }
  return '未知目标';
}
