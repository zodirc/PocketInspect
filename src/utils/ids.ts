/**
 * @file src/utils/ids.ts
 * @brief 生成会话、证据与请求标识。
 */

/**
 * @brief 生成带前缀的短标识，避免依赖加密随机源。
 * @param prefix 标识前缀。
 * @returns 形如 `prefix_时间_随机` 的字符串。
 */
export function createId(prefix: string): string {
  const time = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${time}_${rand}`;
}

/**
 * @brief 返回当前 UTC ISO 时间。
 * @returns ISO-8601 字符串。
 */
export function nowIso(): string {
  return new Date().toISOString();
}
