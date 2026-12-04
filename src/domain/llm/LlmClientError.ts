/**
 * @file src/domain/llm/LlmClientError.ts
 * @brief 模型调用错误，带是否可重试与 Retry-After。
 */

/**
 * @brief 统一模型调用错误。
 */
export class LlmClientError extends Error {
  /**
   * @brief 创建模型调用错误。
   * @param code 标准错误码。
   * @param message 可读说明。
   * @param retryable 是否可重试。
   * @param statusCode HTTP 状态。
   * @param retryAfterSeconds Retry-After 秒数，缺省为 -1。
   */
  constructor(
    readonly code: string,
    message: string,
    readonly retryable: boolean,
    readonly statusCode = 0,
    readonly retryAfterSeconds = -1,
  ) {
    super(message);
    this.name = 'LlmClientError';
  }
}

/**
 * @brief 按状态码和错误码划分重试策略。
 * @param statusCode HTTP 状态。
 * @param errorCode 原生或服务端错误码。
 * @param message 错误说明。
 * @returns 模型调用错误。
 */
export function classifyHttpFailure(statusCode: number, errorCode: string | null, message: string): LlmClientError {
  if (errorCode === 'ERR_LLM_ORIGIN_MISMATCH') {
    return new LlmClientError(errorCode, message || '请求源站与凭据绑定不一致', false, statusCode);
  }
  if (errorCode === 'ERR_OFFLINE' || statusCode === 0 && errorCode === 'ERR_OFFLINE') {
    return new LlmClientError('ERR_OFFLINE', message || '设备离线', false, statusCode);
  }
  if (statusCode === 401 || statusCode === 403 || errorCode === 'ERR_LLM_AUTH') {
    return new LlmClientError('ERR_LLM_AUTH', message || '密钥无效或没有权限', false, statusCode);
  }
  if (statusCode === 402 || errorCode === 'ERR_LLM_QUOTA') {
    return new LlmClientError('ERR_LLM_QUOTA', message || '账户余额不足', false, statusCode);
  }
  if (isContextOverflow(statusCode, errorCode, message)) {
    return new LlmClientError('ERR_LLM_CONTEXT_OVERFLOW', message || '超出上下文窗口', false, statusCode);
  }
  if (statusCode === 400 || errorCode === 'ERR_LLM_BAD_REQUEST') {
    return new LlmClientError('ERR_LLM_BAD_REQUEST', message || '请求参数或模型名不匹配', false, statusCode);
  }
  if (statusCode === 429 || errorCode === 'ERR_LLM_RATE_LIMIT') {
    return new LlmClientError('ERR_LLM_RATE_LIMIT', message || '触发速率限制', true, statusCode);
  }
  if (statusCode === 502 || statusCode === 503 || statusCode === 529 || errorCode === 'ERR_LLM_OVERLOADED') {
    return new LlmClientError('ERR_LLM_OVERLOADED', message || '模型服务繁忙', true, statusCode);
  }
  if (errorCode === 'ERR_LLM_TIMEOUT' || errorCode === 'ERR_TIMEOUT') {
    return new LlmClientError('ERR_LLM_TIMEOUT', message || '流式读取超时', true, statusCode);
  }
  if (errorCode === 'ERR_LLM_CANCELLED') {
    return new LlmClientError('ERR_LLM_CANCELLED', message || '已取消', false, statusCode);
  }
  return new LlmClientError(errorCode || 'ERR_UNKNOWN', message || '模型调用失败', false, statusCode);
}

/**
 * @brief 判断是否为上下文超限。
 * @param statusCode HTTP 状态。
 * @param errorCode 错误码。
 * @param message 说明。
 * @returns 是否超限。
 */
function isContextOverflow(statusCode: number, errorCode: string | null, message: string): boolean {
  if (errorCode === 'ERR_LLM_CONTEXT_OVERFLOW') {
    return true;
  }
  const text = `${errorCode ?? ''} ${message}`.toLowerCase();
  return statusCode === 400 && (text.includes('context_length') || text.includes('context length') || text.includes('too many tokens'));
}
