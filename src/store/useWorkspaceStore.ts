/**
 * @file src/store/useWorkspaceStore.ts
 * @brief 按报告和会话重算工作台块，并把隐藏偏好写进配置命名空间。
 */

import { create } from 'zustand';
import type { AppRuntime } from '../app/runtime';
import { parseWorkspacePrefs, planWorkspace, type WorkspaceBlock, type WorkspaceBlockType, type WorkspacePrefs } from '../domain/capabilities/workspace/planWorkspace';
import { useAgentSessionStore } from './useAgentSessionStore';
import { useInspectStore } from './useInspectStore';

const DOC_KEY = 'workspace.json';

/**
 * @brief 工作台布局状态。
 */
interface WorkspaceState {
  runtime: AppRuntime | null;
  blocks: WorkspaceBlock[];
  prefs: WorkspacePrefs | null;
  prefsError: string | null;
  bind: (runtime: AppRuntime) => Promise<void>;
  hide: (type: WorkspaceBlockType) => Promise<void>;
  pin: (type: WorkspaceBlockType) => Promise<void>;
  importPrefs: (raw: string) => Promise<void>;
  exportPrefs: () => string;
  resetPrefs: () => Promise<void>;
  recompute: () => void;
}

let watched = false;

/**
 * @brief 工作台块。块数据来自巡检和排障 store，不单独再存一份报告。
 */
export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  runtime: null,
  blocks: [],
  prefs: null,
  prefsError: null,
  bind: async runtime => {
    set({ runtime });
    ensureWatch();
    try {
      const raw = await runtime.gateway.storage.readJsonDocument('config', DOC_KEY);
      const parsed = parseWorkspacePrefs(raw);
      set({ prefs: parsed.prefs, prefsError: parsed.error });
    } catch {
      set({ prefs: null, prefsError: '布局文档已忽略' });
    }
    get().recompute();
  },
  hide: async type => {
    const current = get().prefs ?? { hidden: [], pinned: [] };
    const next: WorkspacePrefs = {
      hidden: current.hidden.includes(type) ? current.hidden : [...current.hidden, type],
      pinned: current.pinned,
    };
    await writePrefs(get().runtime, next);
    set({ prefs: next, prefsError: null });
    get().recompute();
  },
  pin: async type => {
    const current = get().prefs ?? { hidden: [], pinned: [] };
    const next: WorkspacePrefs = {
      hidden: current.hidden,
      pinned: [type, ...current.pinned.filter(item => item !== type)],
    };
    await writePrefs(get().runtime, next);
    set({ prefs: next, prefsError: null });
    get().recompute();
  },
  importPrefs: async raw => {
    const parsed = parseWorkspacePrefs(raw);
    if (!parsed.prefs) {
      set({ prefs: null, prefsError: parsed.error ?? '布局文档已忽略' });
      get().recompute();
      return;
    }
    await writePrefs(get().runtime, parsed.prefs);
    set({ prefs: parsed.prefs, prefsError: null });
    get().recompute();
  },
  exportPrefs: () => JSON.stringify(get().prefs ?? { hidden: [], pinned: [] }),
  resetPrefs: async () => {
    const runtime = get().runtime;
    if (runtime) {
      await runtime.gateway.storage.deleteJsonDocument('config', DOC_KEY);
    }
    set({ prefs: null, prefsError: null });
    get().recompute();
  },
  recompute: () => {
    const report = useInspectStore.getState().report;
    const session = useAgentSessionStore.getState().session;
    const failing = report?.ruleResults.filter(item => item.status === 'FAIL' || item.status === 'WARN') ?? [];
    set({
      blocks: planWorkspace({
        hasReport: Boolean(report),
        hasHttp: (report?.probes.http.length ?? 0) > 0,
        hasDns: (report?.probes.dns.length ?? 0) > 0,
        hasTcp: (report?.probes.tcp.length ?? 0) > 0,
        failingRules: failing.map(item => ({ ruleId: item.ruleId, status: item.status, severity: item.severity })),
        hasSession: Boolean(session),
        phase: session?.phase ?? null,
        prefs: get().prefs,
      }),
    });
  },
}));

/**
 * @brief 报告或会话一变就重算块。只注册一次。
 */
function ensureWatch(): void {
  if (watched) {
    return;
  }
  watched = true;
  useInspectStore.subscribe(() => useWorkspaceStore.getState().recompute());
  useAgentSessionStore.subscribe(() => useWorkspaceStore.getState().recompute());
}

/**
 * @brief 把偏好写进配置命名空间。
 * @param runtime 运行时。
 * @param prefs 偏好。
 */
async function writePrefs(runtime: AppRuntime | null, prefs: WorkspacePrefs): Promise<void> {
  if (!runtime) {
    return;
  }
  await runtime.gateway.storage.writeJsonDocument('config', DOC_KEY, JSON.stringify(prefs));
}
