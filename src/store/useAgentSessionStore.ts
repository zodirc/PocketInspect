/**
 * @file src/store/useAgentSessionStore.ts
 * @brief 排障会话、审批等待与前后台恢复。
 */

import { create } from 'zustand';
import { DiagnosticAgentRunner } from '../domain/agent/runner/DiagnosticAgentRunner';
import type { ApprovalDecision, DiagnosticSession, PendingApproval } from '../types/agent';
import type { InspectionFacts } from '../types/snapshot';
import type { AppRuntime } from '../app/runtime';
import { useActiveStreamSlice } from './useActiveStreamSlice';

/**
 * @brief 排障 store。
 */
interface AgentState {
  runtime: AppRuntime | null;
  session: DiagnosticSession | null;
  sessions: Array<{ id: string; title: string; phase: string; updatedAtIso: string }>;
  resumeHint: boolean;
  approvalWaiter: ((decisions: ApprovalDecision[]) => void) | null;
  bind: (runtime: AppRuntime) => void;
  refreshSessions: () => Promise<void>;
  startFromRule: (facts: InspectionFacts, summary: string, ruleId: string, title: string) => Promise<void>;
  startFromIntent: (intent: string) => Promise<void>;
  steer: (text: string) => void;
  resolveApproval: (decisions: ApprovalDecision[]) => void;
  cancel: () => void;
  markInterrupted: () => void;
  continueAfterInterrupt: () => Promise<void>;
}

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
    await run(get, set, title, `请深度归因规则 ${ruleId}：${title}`, facts, summary, ruleId);
  },
  startFromIntent: async intent => {
    await run(get, set, intent.slice(0, 24) || '排障', intent);
  },
  steer: text => {
    const session = get().session;
    const runtime = get().runtime;
    if (!session || !runtime) {
      return;
    }
    runnerOf(get).steer(session, text);
  },
  resolveApproval: decisions => {
    const waiter = get().approvalWaiter;
    set({ approvalWaiter: null });
    waiter?.(decisions);
  },
  cancel: () => {
    const session = get().session;
    if (session) {
      runnerOf(get).cancel(session);
      set({ session: { ...session } });
    }
  },
  markInterrupted: () => set({ resumeHint: true }),
  continueAfterInterrupt: async () => {
    const session = get().session;
    if (!session) {
      return;
    }
    set({ resumeHint: false });
    const next = await runnerOf(get).runTurn(session);
    set({ session: { ...next } });
  },
}));

/**
 * @brief 每个 store 复用同一个运行器，保证脱敏器和死循环计数不丢。
 */
const runners = new WeakMap<AppRuntime, DiagnosticAgentRunner>();

/**
 * @brief 取得或创建运行器。
 * @param get 状态读取。
 * @returns 运行器。
 */
function runnerOf(get: () => AgentState): DiagnosticAgentRunner {
  const runtime = get().runtime;
  if (!runtime) {
    throw new Error('运行时尚未就绪');
  }
  const existing = runners.get(runtime);
  if (existing) {
    return existing;
  }
  let created: DiagnosticAgentRunner;
  created = new DiagnosticAgentRunner({
    registry: runtime.registry,
    llm: runtime.llm,
    memory: runtime.memory,
    routing: {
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
    },
    sessionBridge: runtime.sessionBridge,
    isOnline: () => true,
    requestApproval: pending => waitForApproval(get, pending),
    onPhase: session => useAgentSessionStore.setState({ session: { ...session } }),
    onDelta: delta => {
      if (delta.kind === 'thinking') {
        useActiveStreamSlice.getState().appendThinking(delta.text);
      }
      if (delta.kind === 'text') {
        useActiveStreamSlice.getState().appendText(delta.text);
      }
    },
  });
  runners.set(runtime, created);
  return created;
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
      session: current ? { ...current, pendingApprovals: pending } : current,
    });
  });
}

/**
 * @brief 启动一轮排障。
 */
async function run(
  get: () => AgentState,
  set: (partial: Partial<AgentState>) => void,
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
  const routing = await runtime.profiles.load();
  const online = facts ? facts.network.isConnected : true;
  useActiveStreamSlice.getState().reset();
  const runner = runnerOf(get);
  const session = runner.createSession({
    title,
    userIntent: intent,
    baselineFacts: facts,
    baselineSummary: summary,
    focusRuleId: ruleId,
    baselineCapturedAtMs: Date.now(),
  });
  set({ session, resumeHint: false });
  if (!online) {
    const done = await new DiagnosticAgentRunner({
      ...runnerDeps(runtime, get),
      isOnline: () => false,
    }).runTurn(session);
    set({ session: { ...done } });
    return;
  }
  if (!routing) {
    session.phase = 'FAILED';
    session.failure = { code: 'ERR_LLM_AUTH', message: '尚未配置模型，离线巡检仍可使用', retryable: false };
    set({ session: { ...session } });
    return;
  }
  const bound = new DiagnosticAgentRunner({
    ...runnerDeps(runtime, get),
    routing,
    isOnline: () => online,
  });
  runners.set(runtime, bound);
  const done = await bound.runTurn(session);
  set({ session: { ...done } });
  await get().refreshSessions();
}

/**
 * @brief 组装运行器公共依赖。
 */
function runnerDeps(runtime: AppRuntime, get: () => AgentState) {
  return {
    registry: runtime.registry,
    llm: runtime.llm,
    memory: runtime.memory,
    routing: {
      primaryProfile: {
        id: 'unset',
        name: '未配置',
        protocol: 'openai-compatible' as const,
        baseUrl: 'https://invalid.localhost',
        modelId: 'unset',
        contextWindowTokens: 128000,
        maxOutputTokens: 1024,
        keyMaskPreview: null,
        allowPlainHttpLan: false,
      },
    },
    sessionBridge: runtime.sessionBridge,
    requestApproval: (pending: PendingApproval[]) => waitForApproval(get, pending),
    isOnline: () => true,
    onPhase: (session: DiagnosticSession) => useAgentSessionStore.setState({ session: { ...session } }),
    onDelta: (delta: { kind: string; text: string }) => {
      if (delta.kind === 'thinking') {
        useActiveStreamSlice.getState().appendThinking(delta.text);
      }
      if (delta.kind === 'text') {
        useActiveStreamSlice.getState().appendText(delta.text);
      }
    },
  };
}
