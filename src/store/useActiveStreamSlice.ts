/**
 * @file src/store/useActiveStreamSlice.ts
 * @brief 正在增长的流式文本。与历史消息分离，避免整表重绘。
 */

import { create } from 'zustand';

/**
 * @brief 当前回合的流式切片。
 */
interface StreamSlice {
  thinking: string;
  text: string;
  appendThinking: (chunk: string) => void;
  appendText: (chunk: string) => void;
  reset: () => void;
}

/**
 * @brief 高频流式状态。只驱动底部一个页脚组件。
 */
export const useActiveStreamSlice = create<StreamSlice>(set => ({
  thinking: '',
  text: '',
  appendThinking: chunk => set(state => ({ thinking: state.thinking + chunk })),
  appendText: chunk => set(state => ({ text: state.text + chunk })),
  reset: () => set({ thinking: '', text: '' }),
}));
