/**
 * @file src/utils/tokens.ts
 * @brief 按字符类别估算 Token，并用真实用量校准系数。
 */

/**
 * @brief Token 估算系数。
 */
export interface TokenCoefficients {
  cjk: number;
  ascii: number;
}

/**
 * @brief 架构约定的初始估算系数。
 */
export const DEFAULT_TOKEN_COEFFICIENTS: TokenCoefficients = { cjk: 1.5, ascii: 0.28 };

/**
 * @brief 判断码点是否按 CJK 系数计费。
 * @param code Unicode 码点。
 * @returns 为真时使用 CJK 系数。
 */
function isCjk(code: number): boolean {
  return code > 0x2e80;
}

/**
 * @brief 估算一段文本的 Token 数。
 * @param text 待估算文本。
 * @param coefficients 字符系数。
 * @returns 估算 Token，至少为 0。
 */
export function estimateTokens(
  text: string,
  coefficients: TokenCoefficients = DEFAULT_TOKEN_COEFFICIENTS,
): number {
  let tokens = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    tokens += isCjk(code) ? coefficients.cjk : coefficients.ascii;
  }
  return tokens;
}

/**
 * @brief 用真实 inputTokens 校准系数，保持 CJK/ASCII 比例。
 * @param text 对应请求的文本。
 * @param actualInputTokens 服务商返回的输入 Token。
 * @param previous 当前系数。
 * @returns 向真实值靠拢后的系数。
 */
export function calibrateCoefficients(
  text: string,
  actualInputTokens: number,
  previous: TokenCoefficients = DEFAULT_TOKEN_COEFFICIENTS,
): TokenCoefficients {
  const estimated = estimateTokens(text, previous);
  if (estimated <= 0 || actualInputTokens <= 0) {
    return previous;
  }
  const scale = actualInputTokens / estimated;
  const blended = 0.7 + 0.3 * scale;
  return {
    cjk: round3(previous.cjk * blended),
    ascii: round3(previous.ascii * blended),
  };
}

/**
 * @brief 保留三位小数。
 * @param value 原值。
 * @returns 三位小数。
 */
function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}
