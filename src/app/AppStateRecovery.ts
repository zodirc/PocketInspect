/**
 * @file src/app/AppStateRecovery.ts
 * @brief 监听前后台切换。退到后台后若会话仍在流式阶段，回到前台提示续跑。
 */

import { AppState } from 'react-native';
import { useAgentSessionStore } from '../store/useAgentSessionStore';

/**
 * @brief 注册前后台监听。
 * @returns 取消函数。
 */
export function bindAppStateRecovery(): () => void {
  const subscription = AppState.addEventListener('change', state => {
    const session = useAgentSessionStore.getState().session;
    if (state === 'active' && session && (session.phase === 'STREAMING_MODEL' || session.phase === 'EXECUTING_TOOLS' || session.interrupted)) {
      useAgentSessionStore.getState().markInterrupted();
    }
  });
  return () => subscription.remove();
}
