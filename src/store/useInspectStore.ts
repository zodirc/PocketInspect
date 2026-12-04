/**
 * @file src/store/useInspectStore.ts
 * @brief 离线基线快检的界面状态。
 */

import { create } from 'zustand';
import type { DiagnosticReportV2 } from '../types/report';
import type { AppRuntime } from '../app/runtime';

/**
 * @brief 工作台状态。
 */
interface InspectState {
  runtime: AppRuntime | null;
  running: boolean;
  report: DiagnosticReportV2 | null;
  error: string | null;
  bind: (runtime: AppRuntime) => void;
  runBaseline: () => Promise<void>;
}

/**
 * @brief 一键巡检 store。健康报告会写入滚动基线。
 */
export const useInspectStore = create<InspectState>((set, get) => ({
  runtime: null,
  running: false,
  report: null,
  error: null,
  bind: runtime => set({ runtime }),
  runBaseline: async () => {
    const runtime = get().runtime;
    if (!runtime) {
      return;
    }
    set({ running: true, error: null });
    try {
      const report = await runtime.orchestrator.run({
        repository: runtime.reports,
        onHealthyBaseline: item => runtime.memory.recordHealthy(item),
      });
      set({ report, running: false });
    } catch (error) {
      set({ running: false, error: error instanceof Error ? error.message : '巡检失败' });
    }
  },
}));
