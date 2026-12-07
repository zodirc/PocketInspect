/**
 * @file src/store/useProbeProgressStore.ts
 * @brief 最近一条原生探测进度。只给进度行订阅，不进会话消息。
 */

import { create } from 'zustand';

/**
 * @brief 一条探测进度。
 */
export interface ProbeProgressEvent {
  requestId: string;
  kind: string;
  index: number;
  total: number;
  label: string;
}

/**
 * @brief 进度状态。
 */
interface ProbeProgressState {
  current: ProbeProgressEvent | null;
  tools: string[];
  setCurrent: (event: ProbeProgressEvent) => void;
  setTools: (tools: string[]) => void;
  clear: () => void;
}

/**
 * @brief 当前批次的进度。index 从 0 起，界面显示时加一。
 */
export const useProbeProgressStore = create<ProbeProgressState>(set => ({
  current: null,
  tools: [],
  setCurrent: event => set({ current: event }),
  setTools: tools => set({ tools }),
  clear: () => set({ current: null, tools: [] }),
}));
