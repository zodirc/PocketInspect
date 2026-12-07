/**
 * @file src/app/frameHitch.ts
 * @brief 前台帧间隔监控。只记录明显卡顿，避免写盘把卡顿再放大。
 */

import { AppState } from 'react-native';

const FRAME_BUDGET_MS = 1000 / 60;

/**
 * @brief 开始监控帧间隔。应用不在前台时不记录。
 * @param onHitch 间隔超过阈值时回调，参数是间隔毫秒。
 * @returns 停止函数。
 */
export function bindFrameHitchMonitor(onHitch: (durationMs: number) => void): () => void {
  let last = Date.now();
  let lastRecord = 0;
  let frame = 0;
  let stopped = false;
  const tick = () => {
    if (stopped) {
      return;
    }
    const now = Date.now();
    const gap = now - last;
    last = now;
    const hitch = gap - FRAME_BUDGET_MS;
    if (AppState.currentState === 'active' && gap > 50 && hitch > 0 && now - lastRecord > 500) {
      lastRecord = now;
      onHitch(hitch);
    }
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return () => {
    stopped = true;
    cancelAnimationFrame(frame);
  };
}
