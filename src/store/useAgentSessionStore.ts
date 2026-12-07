/**
 * @file src/store/useAgentSessionStore.ts
 * @brief 排障会话、审批等待、历史恢复与报告固化。
 */

import { create } from 'zustand';
import type { AgentRunnerDeps } from '../domain/agent/runner/DiagnosticAgentRunner';
import { DiagnosticAgentRunner } from '../domain/agent/runner/DiagnosticAgentRunner';
import { runConclusionChoice } from '../domain/agent/runner/conclusion';
import { agentInvestigationBlock, buildReport, probesFromArtifacts } from '../domain/capabilities/report/ReportBuilder';
import type { ApprovalDecision, ConclusionChoiceId, DiagnosticSession, PendingApproval } from '../types/agent';
import type { InspectionFacts } from '../types/snapshot';
import type { AppRuntime } from '../app/runtime';
import { perfRing } from '../services/native/perfRing';
import { useActiveStreamSlice } from './useActiveStreamSlice';
import { useInspectStore } from './useInspectStore';
import { useProbeProgressStore } from './useProbeProgressStore';

/**
 * @brief 最近一次会话活动时间。不放进 store，避免每个流式分片都重算工作台。
 */
export const agentActivity = { at: Date.now() };

/**
 * @brief 需要放弃内存中审批或流的阶段。这些阶段恢复后没有活着的 Promise。
 */
const LIVE_PHASES = new Set(['AWAITING_APPROVAL', 'STREAMING_MODEL', 'EXECUTING_TOOLS']);

/**
 * @brief 排障 store。
 */
interface AgentState {
  runtime: AppRuntime | null;
  session: DiagnosticSession | null;
  sessions: Array<{ id: string; title: string; phase: string; updatedAtIso: string; reportId?: string }>;
  resumeHint: boolean;
  approvalWaiter: ((decisions: ApprovalDecision[]) => void) | null;
  bind: (runtime: AppRuntime) => void;
  refreshSessions: () => Promise<void>;
  startFromRule: (facts: InspectionFacts, summary: string, ruleId: string, title: string) => Promise<void>;
  startFromIntent: (intent: string) => Promise<void>;
  openSession: (sessionId: string) => Promise<boolean>;
  continueWith: (text: string) => Promise<void>;
  saveInvestigationReport: () => Promise<string | null>;
  applyConclusionChoice: (choiceId: ConclusionChoiceId, label: string) => Promise<string | null>;
  steer: (text: string) => void;
  resolveApproval: (decisions: ApprovalDecision[]) => void;
  cancel: () => void;
  markInterrupted: () => void;
  continueAfterInterrupt: () => Promise<void>;
}

/**
 * @brief 同一个运行时只保留一个运行器，在线标记和路由配置挂在这份依赖上。
 */
interface RunnerContext {
  runner: DiagnosticAgentRunner;
  online: { current: boolean };
  deps: AgentRunnerDeps;
}

const contexts = new WeakMap<AppRuntime, RunnerContext>();

/**
 * @brief 会话与审批状态。已完成消息放在 session，流式增量不在这里。
 */
export const useAgentSessionStore = create<AgentState>((set, get) => ({
  runtime: null,
  session: null,
  sessions: [],
  resumeHint: false,
  approvalWaiter: null,
  bind: runtime => set({ runtime }),
  refreshSessions: async () => {
    const runtime = get().runtime;
    if (!runtime) {
      return;
    }
    set({ sessions: await runtime.memory.listSessions() });
  },
  startFromRule: async (facts, summary, ruleId, title) => {
    await run(get, title, `请深度归因规则 ${ruleId}：${title}`, facts, summary, ruleId);
  },
  startFromIntent: async intent => {
    const { report, reportImported } = useInspectStore.getState();
    await run(
      get,
      intent.slice(0, 24) || '排障',
      intent,
      report?.facts,
      report ? `${reportImported ? '导入报告 ' : ''}${report.title} / ${report.summary.overallStatus}` : undefined,
    );
  },
  openSession: async sessionId => {
    const runtime = get().runtime;
    if (!runtime) {
      return false;
    }
    const loaded = await runtime.memory.loadSession(sessionId);
    if (!loaded) {
      return false;
    }
    const ctx = ensureContext(runtime, get);
    ctx.runner.restoreSession(loaded);
    if (LIVE_PHASES.has(loaded.phase)) {
      loaded.phase = 'CANCELLED';
      loaded.interrupted = true;
      loaded.pendingApprovals = [];
      await runtime.memory.saveSession(loaded);
      set({ resumeHint: true });
    }
    publish(loaded);
    return true;
  },
  continueWith: async text => {
    const session = get().session;
    if (!session) {
      await run(get, text.slice(0, 24) || '排障', text);
      return;
    }
    const runtime = get().runtime;
    if (!runtime) {
      return;
    }
    const runner = ensureContext(runtime, get).runner;
    if (runner.activeSession(session.id)) {
      runner.steer(session, text);
      return;
    }
    const status = await prepare(runtime, get);
    if (status === 'no-model') {
      failUnconfigured(session);
      return;
    }
    set({ resumeHint: false });
    useActiveStreamSlice.getState().reset();
    const done = await runner.runTurn(session, text);
    settle(session, done);
    await get().refreshSessions();
  },
  saveInvestigationReport: async () => {
    const runtime = get().runtime;
    const shown = get().session;
    const report = useInspectStore.getState().report;
    if (!runtime || !shown || !report) {
      return null;
    }
    const session = ensureContext(runtime, get).runner.activeSession(shown.id) ?? shown;
    if (!session.conclusion) {
      return null;
    }
    if (session.reportId) {
      return session.reportId;
    }
    const routing = await runtime.profiles.load();
    const modelSummary = routing ? `${routing.primaryProfile.name} / ${routing.primaryProfile.modelId}` : 'configured-model';
    const built = buildReport({
      source: 'AGENT_INVESTIGATION',
      title: session.title,
      startedAtMs: Date.parse(session.createdAtIso) || Date.now(),
      facts: report.facts,
      probes: report.probes,
      ruleResults: report.ruleResults,
      collectionErrors: [],
      agentInvestigation: agentInvestigationBlock(
        session.id,
        modelSummary,
        session.plan,
        probesFromArtifacts(session.artifacts),
        session.conclusion,
      ),
    });
    await runtime.reports.save(built.report);
    session.reportId = built.report.id;
    await runtime.memory.saveSession(session);
    publish(session);
    return built.report.id;
  },
  applyConclusionChoice: async (choiceId, label) => {
    let reportId: string | null = null;
    runConclusionChoice(choiceId, label, {
      runBaseline: () => {
        void useInspectStore.getState().runBaseline();
      },
      openReport: () => {
        reportId = 'pending';
      },
      continueWith: text => {
        void get().continueWith(text);
      },
    });
    if (reportId === 'pending') {
      return get().saveInvestigationReport();
    }
    return null;
  },
  steer: text => {
    const session = get().session;
    const runtime = get().runtime;
    if (!session || !runtime) {
      return;
    }
    ensureContext(runtime, get).runner.steer(session, text);
  },
  resolveApproval: decisions => {
    const waiter = get().approvalWaiter;
    set({ approvalWaiter: null });
    waiter?.(decisions);
  },
  cancel: () => {
    const session = get().session;
    const runtime = get().runtime;
    if (!session || !runtime) {
      return;
    }
    ensureContext(runtime, get).runner.cancel(session);
  },
  markInterrupted: () => set({ resumeHint: true }),
  continueAfterInterrupt: async () => {
    const session = get().session;
    const runtime = get().runtime;
    if (!session || !runtime) {
      return;
    }
    const status = await prepare(runtime, get);
    if (status === 'no-model') {
      failUnconfigured(session);
      return;
    }
    set({ resumeHint: false });
    useActiveStreamSlice.getState().reset();
    const runner = ensureContext(runtime, get).runner;
    const next = await runner.runTurn(session);
    settle(session, next);
    await get().refreshSessions();
  },
}));

/**
 * @brief 把运行器里的会话复制进 store，让列表看到新的数组引用。
 * @param session 运行器正在改的会话。
 */
function publish(session: DiagnosticSession): void {
  agentActivity.at = Date.now();
  useAgentSessionStore.setState({
    session: {
      ...session,
      messages: [...session.messages],
      plan: [...session.plan],
      artifacts: { ...session.artifacts },
      pendingApprovals: [...session.pendingApprovals],
      pendingSteer: [...session.pendingSteer],
    },
  });
}

/**
 * @brief 取得或创建运行器。在线状态和路由都写在同一份依赖对象上。
 * @param runtime 应用运行时。
 * @param get 状态读取。
 * @returns 运行器上下文。
 */
function ensureContext(runtime: AppRuntime, get: () => AgentState): RunnerContext {
  const existing = contexts.get(runtime);
  if (existing) {
    return existing;
  }
  const online = { current: true };
  const deps: AgentRunnerDeps = {
    registry: runtime.registry,
    llm: runtime.llm,
    memory: runtime.memory,
    routing: placeholderRouting(),
    sessionBridge: runtime.sessionBridge,
    isOnline: () => online.current,
    requestApproval: pending => waitForApproval(get, pending),
    onPhase: session => {
      const runner = contexts.get(runtime)?.runner;
      const shown = useAgentSessionStore.getState().session;
      if ((runner && !runner.isCurrent(session)) || (shown && shown.id !== session.id)) {
        return;
      }
      publish(session);
      if (session.phase !== 'STREAMING_MODEL') {
        useActiveStreamSlice.getState().reset();
      }
      if (session.phase !== 'EXECUTING_TOOLS') {
        useProbeProgressStore.getState().clear();
      }
    },
    onToolBatch: names => useProbeProgressStore.getState().setTools(names),
    onDelta: delta => {
      agentActivity.at = Date.now();
      if (delta.kind === 'thinking') {
        useActiveStreamSlice.getState().appendThinking(delta.text);
      }
      if (delta.kind === 'text') {
        useActiveStreamSlice.getState().appendText(delta.text);
      }
    },
    onSpan: span => perfRing.record({ ...span, at: new Date().toISOString() }),
  };
  const created: RunnerContext = { runner: new DiagnosticAgentRunner(deps), online, deps };
  contexts.set(runtime, created);
  return created;
}

/**
 * @brief 刷新在线状态和模型路由。离线时仍允许进入确定性结论。
 * @param runtime 应用运行时。
 * @param get 状态读取。
 * @returns 是否可以调用模型。
 */
async function prepare(runtime: AppRuntime, get: () => AgentState): Promise<'ready' | 'offline' | 'no-model'> {
  const ctx = ensureContext(runtime, get);
  ctx.online.current = await readOnline(runtime);
  const routing = await runtime.profiles.load();
  if (routing) {
    ctx.deps.routing = routing;
  }
  if (!ctx.online.current) {
    return 'offline';
  }
  return routing ? 'ready' : 'no-model';
}

/**
 * @brief 读取当前是否联网。采集失败按离线处理，避免误打模型。
 * @param runtime 应用运行时。
 * @returns 是否联网。
 */
async function readOnline(runtime: AppRuntime): Promise<boolean> {
  try {
    const state = await runtime.gateway.inspector.getNetworkState();
    return state.isConnected;
  } catch {
    return false;
  }
}

/**
 * @brief 决定基线快照的采集时间。现场巡检超过 60 秒就不再当作当前事实；刚导入的报告保留为对比基线。
 * @param input 是否带有事实、报告时间和是否来自导入。
 * @returns 传给会话的采集时间。没有事实时为空。
 */
export function baselineCapturedAtMsFor(input: { hasFacts: boolean; createdAtIso?: string; imported: boolean }): number | undefined {
  if (!input.hasFacts || input.imported) {
    return undefined;
  }
  const parsed = input.createdAtIso ? Date.parse(input.createdAtIso) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * @brief 启动一轮排障。离线和在线共用同一个运行器。
 */
async function run(
  get: () => AgentState,
  title: string,
  intent: string,
  facts?: InspectionFacts,
  summary?: string,
  ruleId?: string,
) {
  const runtime = get().runtime;
  if (!runtime) {
    return;
  }
  const status = await prepare(runtime, get);
  useActiveStreamSlice.getState().reset();
  const session = ensureContext(runtime, get).runner.createSession({
    title,
    userIntent: intent,
    baselineFacts: facts,
    baselineSummary: summary,
    focusRuleId: ruleId,
    baselineCapturedAtMs: baselineCapturedAtMsFor({
      hasFacts: Boolean(facts),
      createdAtIso: useInspectStore.getState().report?.createdAtIso,
      imported: useInspectStore.getState().reportImported,
    }),
  });
  useAgentSessionStore.setState({ resumeHint: false });
  publish(session);
  if (status === 'no-model') {
    failUnconfigured(session);
    return;
  }
  const done = await ensureContext(runtime, get).runner.runTurn(session);
  settle(session, done);
  await get().refreshSessions();
}

/**
 * @brief 只把仍属于当前轮次的结果发布到界面。
 * @param started runTurn 开始时的会话。
 * @param done runTurn 返回的会话。
 */
function settle(started: DiagnosticSession, done: DiagnosticSession): void {
  const runtime = useAgentSessionStore.getState().runtime;
  const runner = runtime ? contexts.get(runtime)?.runner : undefined;
  const shown = useAgentSessionStore.getState().session;
  if ((runner && runner.wasSuperseded(started)) || (shown && shown.id !== done.id)) {
    return;
  }
  publish(done);
}

/**
 * @brief 没有模型配置时停在失败态，离线巡检仍可用。
 * @param session 当前会话。
 */
function failUnconfigured(session: DiagnosticSession): void {
  session.phase = 'FAILED';
  session.failure = { code: 'ERR_LLM_AUTH', message: '尚未配置模型，离线巡检仍可使用', retryable: false };
  publish(session);
}

/**
 * @brief 还没读到路由时使用的占位配置。真正发请求前会被替换。
 * @returns 不会被保存的占位路由。
 */
function placeholderRouting(): AgentRunnerDeps['routing'] {
  return {
    primaryProfile: {
      id: 'unset',
      name: '未配置',
      protocol: 'openai-compatible',
      baseUrl: 'https://invalid.localhost',
      modelId: 'unset',
      contextWindowTokens: 128000,
      maxOutputTokens: 1024,
      keyMaskPreview: null,
      allowPlainHttpLan: false,
    },
  };
}

/**
 * @brief 把审批挂起成 Promise，由内联卡片完成。
 * @param get 状态读取。
 * @param pending 待审批项。
 * @returns 用户决定。
 */
function waitForApproval(get: () => AgentState, pending: PendingApproval[]): Promise<ApprovalDecision[]> {
  return new Promise(resolve => {
    const current = get().session;
    useAgentSessionStore.setState({
      approvalWaiter: resolve,
      session: current ? { ...current, pendingApprovals: [...pending] } : current,
    });
  });
}
