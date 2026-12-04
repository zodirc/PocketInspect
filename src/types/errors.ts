/**
 * @file src/types/errors.ts
 * @brief 采集、探测与云端模型治理的统一错误码。
 */

/**
 * @brief 底层采集与网络探测错误码。
 */
export const ProbeErrorCodes = {
  ERR_TIMEOUT: 'ERR_TIMEOUT',
  ERR_OFFLINE: 'ERR_OFFLINE',
  ERR_DNS_NXDOMAIN: 'ERR_DNS_NXDOMAIN',
  ERR_DNS_FAIL: 'ERR_DNS_FAIL',
  ERR_TCP_REFUSED: 'ERR_TCP_REFUSED',
  ERR_TCP_UNREACHABLE: 'ERR_TCP_UNREACHABLE',
  ERR_TLS_HANDSHAKE: 'ERR_TLS_HANDSHAKE',
  ERR_ATS_BLOCKED: 'ERR_ATS_BLOCKED',
  ERR_OS_RESTRICTED: 'ERR_OS_RESTRICTED',
  ERR_STORAGE_IO: 'ERR_STORAGE_IO',
} as const;

/**
 * @brief 云端模型与 Agent 治理错误码。
 */
export const AgentErrorCodes = {
  ERR_LLM_ORIGIN_MISMATCH: 'ERR_LLM_ORIGIN_MISMATCH',
  ERR_LLM_AUTH: 'ERR_LLM_AUTH',
  ERR_LLM_QUOTA: 'ERR_LLM_QUOTA',
  ERR_LLM_RATE_LIMIT: 'ERR_LLM_RATE_LIMIT',
  ERR_LLM_OVERLOADED: 'ERR_LLM_OVERLOADED',
  ERR_LLM_CONTEXT_OVERFLOW: 'ERR_LLM_CONTEXT_OVERFLOW',
  ERR_LLM_BAD_REQUEST: 'ERR_LLM_BAD_REQUEST',
  ERR_LLM_TIMEOUT: 'ERR_LLM_TIMEOUT',
  ERR_LLM_CANCELLED: 'ERR_LLM_CANCELLED',
  ERR_TOOL_POLICY_DENIED: 'ERR_TOOL_POLICY_DENIED',
  ERR_DOOM_LOOP_STOPPED: 'ERR_DOOM_LOOP_STOPPED',
  ERR_BUDGET_EXCEEDED: 'ERR_BUDGET_EXCEEDED',
} as const;

/**
 * @brief 全部标准错误码联合类型。
 */
export type DiagnosticErrorCode =
  | (typeof ProbeErrorCodes)[keyof typeof ProbeErrorCodes]
  | (typeof AgentErrorCodes)[keyof typeof AgentErrorCodes]
  | 'ERR_UNKNOWN';

/**
 * @brief 可序列化的诊断错误。
 */
export interface DiagnosticError {
  code: DiagnosticErrorCode | string;
  message: string;
  retryable: boolean;
}

/**
 * @brief 构造一条诊断错误。
 * @param code 标准错误码。
 * @param message 面向界面或模型的可读说明。
 * @param retryable 是否允许调用方重试。
 * @returns 诊断错误对象。
 */
export function diagnosticError(
  code: string,
  message: string,
  retryable = false,
): DiagnosticError {
  return { code, message, retryable };
}
