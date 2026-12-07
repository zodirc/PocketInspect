/**
 * @file src/app/AppStateRecovery.ts
 * @brief 回到前台时，只中断已经空闲过久的流式或工具阶段。
 */

import { AppState } from 'react-native';
import { agentActivity, useAgentSessionStore } from '../store/useAgentSessionStore';

const IDLE_MS = 45_000;

/**
 * @brief 注册前后台监听。审批等待不被这次回到前台取消。
 * @returns 取消函数。
 */
export function bindAppStateRecovery(): () => void {
  const subscription = AppState.addEventListener('change', state => {
    if (state !== 'active') {
      return;
    }
    const store = useAgentSessionStore.getState();
    const session = store.session;
    if (!session || session.phase === 'AWAITING_APPROVAL') {
      return;
    }
    const live = session.phase === 'STREAMING_MODEL' || session.phase === 'EXECUTING_TOOLS';
    if (live && Date.now() - agentActivity.at > IDLE_MS) {
      store.cancel();
      store.markInterrupted();
      return;
    }
    if (session.interrupted) {
      store.markInterrupted();
    }
  });
  return () => subscription.remove();
}
