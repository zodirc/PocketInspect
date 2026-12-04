/**
 * @file src/utils/sleep.ts
 * @brief 可中止的等待，供指数退避使用。
 */

/**
 * @brief 等待指定毫秒，中止信号触发时提前结束。
 * @param ms 等待毫秒。
 * @param signal 可选中止信号。
 * @returns 等待结束的 Promise。
 */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
