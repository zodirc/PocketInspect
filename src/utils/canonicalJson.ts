/**
 * @file src/utils/canonicalJson.ts
 * @brief 对象键有序的 JSON 序列化，用于工具调用签名。
 */

/**
 * @brief 按键名字典序序列化，保证相同语义得到相同字节。
 * @param value 任意 JSON 值。
 * @returns 规范化 JSON 文本。
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(item => canonicalJson(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const body = keys.map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',');
  return `{${body}}`;
}
