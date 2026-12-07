/**
 * @file src/services/native/ports.ts
 * @brief 四个 TurboModule 的领域端口。实现位于原生网关，测试可注入内存替身。
 */

import type { DiagnosticError } from '../../types/errors';
import type {
  DnsProbeItem,
  HttpProbeItem,
  ReportIndexItem,
  TcpProbeItem,
  TcpTargetInput,
} from '../../types/report';
import type { FieldMetricBool, FieldMetricString } from '../../types/snapshot';

/**
 * @brief 允许的沙箱命名空间。
 */
export type StorageNamespace = 'sessions' | 'memory' | 'config';

/**
 * @brief 设备原始采集结构。
 */
export interface DeviceRawInfo {
  platform: string;
  brand: string;
  modelName: string;
  modelIdentifier: string;
  osVersion: string;
  buildNumber: string;
  securityPatch: FieldMetricString;
  cpuArch: string;
  supportedAbis: string[];
  cpuCores: number;
  totalMemoryBytes: number;
  availableMemoryBytes: number;
  totalStorageBytes: number;
  availableStorageBytes: number;
  batteryLevel: number;
  batteryState: string;
  screenWidthPx: number;
  screenHeightPx: number;
  pixelDensity: number;
}

/**
 * @brief 环境原始采集结构。
 */
export interface EnvironmentRawInfo {
  isEmulator: boolean;
  isRootedOrJailbrokenHeuristic: FieldMetricBool;
  isDebuggerAttached: boolean;
  isDevModeEnabled: FieldMetricBool;
  isLowPowerMode: boolean;
  locale: string;
  timeZone: string;
  utcOffsetMinutes: number;
  systemUptimeSeconds: number;
  isSandboxWritable: boolean;
}

/**
 * @brief 网络路径原始采集结构。
 */
export interface NetworkStateRawInfo {
  isConnected: boolean;
  connectionType: string;
  isExpensiveOrMetered: boolean;
  isVpnActive: FieldMetricBool;
  isProxyConfigured: boolean;
  proxyHost: string | null;
  proxyPort: number | null;
  interfaceAddresses: string[];
}

/**
 * @brief DNS / TCP 探测端口。
 */
export interface NetProbePort {
  resolveDns(hosts: readonly string[], timeoutMs: number): Promise<DnsProbeItem[]>;
  probeTcpBatch(targets: readonly TcpTargetInput[], timeoutMs: number): Promise<TcpProbeItem[]>;
}

/**
 * @brief 平台采集与 HTTP 计时端口。
 */
export interface PlatformInspectorPort {
  getDeviceInfo(): Promise<DeviceRawInfo>;
  getEnvironmentInfo(): Promise<EnvironmentRawInfo>;
  getNetworkState(): Promise<NetworkStateRawInfo>;
  probeHttp(urls: readonly string[], timeoutMs: number): Promise<HttpProbeItem[]>;
}

/**
 * @brief 沙箱文档与报告存储端口。
 */
export interface ReportStoragePort {
  saveReport(summary: ReportIndexItem, reportJson: string, maxKeepCount: number): Promise<string>;
  getReportIndex(): Promise<ReportIndexItem[]>;
  getReportDetailJson(reportId: string): Promise<string | null>;
  deleteReport(reportId: string): Promise<boolean>;
  clearAllReports(): Promise<void>;
  exportReportFile(reportId: string, format: string, markdownContent: string | null): Promise<boolean>;
  writeJsonDocument(namespace: string, docKey: string, jsonContent: string): Promise<boolean>;
  readJsonDocument(namespace: string, docKey: string): Promise<string | null>;
  deleteJsonDocument(namespace: string, docKey: string): Promise<boolean>;
  listDocumentKeys(namespace: string): Promise<string[]>;
}

/**
 * @brief 原生流式事件。
 */
export interface LlmStreamEvent {
  requestId: string;
  eventType: 'OPEN' | 'CHUNK' | 'COMPLETE' | 'ERROR' | string;
  statusCode: number;
  chunk: string | null;
  retryAfterSeconds: number;
  errorCode: string | null;
  errorMessage: string | null;
}

/**
 * @brief 流式请求。密钥由 profileId 在原生层解析。
 */
export interface LlmStreamRequest {
  requestId: string;
  profileId: string;
  endpointUrl: string;
  authHeaderName: string;
  authSchemePrefix: string;
  extraHeadersJson: string;
  bodyJson: string;
  connectTimeoutMs: number;
  idleReadTimeoutMs: number;
}

/**
 * @brief 凭据与流式传输端口。明文密钥只在 saveCredential 调用瞬间经过，不进入领域状态。
 */
export interface LlmTransportPort {
  saveCredential(
    profileId: string,
    allowedOrigin: string,
    allowPlainHttpLan: boolean,
    apiKey: string,
  ): Promise<string>;
  hasCredential(profileId: string): Promise<boolean>;
  deleteCredential(profileId: string): Promise<boolean>;
  startStream(request: LlmStreamRequest): Promise<void>;
  cancelStream(requestId: string): Promise<void>;
  subscribe(listener: (event: LlmStreamEvent) => void): () => void;
}

/**
 * @brief 聚合后的原生网关。
 */
export interface NativeGateway {
  netProbe: NetProbePort;
  inspector: PlatformInspectorPort;
  storage: ReportStoragePort;
  llm: LlmTransportPort;
  dispose?: () => void;
}

/**
 * @brief 把未知异常收成诊断错误，避免原生异常穿透。
 * @param error 捕获到的异常。
 * @param fallbackCode 缺省错误码。
 * @returns 诊断错误。
 */
export function toDiagnosticError(error: unknown, fallbackCode = 'ERR_UNKNOWN'): DiagnosticError {
  if (error && typeof error === 'object' && 'code' in error && 'message' in error) {
    const record = error as { code: string; message: string; retryable?: boolean };
    return { code: record.code, message: record.message, retryable: Boolean(record.retryable) };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { code: fallbackCode, message, retryable: false };
}
