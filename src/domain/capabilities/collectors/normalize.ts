/**
 * @file src/domain/capabilities/collectors/normalize.ts
 * @brief 把原生原始结构收成稳定快照，并补齐降级元数据。
 */

import type {
  DeviceRawInfo,
  EnvironmentRawInfo,
  NetworkStateRawInfo,
} from '../../../services/native/ports';
import type {
  DeviceSnapshot,
  EnvironmentSnapshot,
  FieldMetricBool,
  FieldMetricString,
  FieldStatus,
  InspectionFacts,
  NetworkSnapshot,
} from '../../../types/snapshot';

/**
 * @brief 把任意状态字符串收成字段状态。
 * @param status 原生状态。
 * @returns 标准字段状态。
 */
function asStatus(status: string): FieldStatus {
  if (
    status === 'OK' ||
    status === 'UNSUPPORTED_BY_OS' ||
    status === 'PERMISSION_DENIED' ||
    status === 'ERROR'
  ) {
    return status;
  }
  return 'ERROR';
}

/**
 * @brief 规范化字符串指标。
 * @param metric 原始指标。
 * @returns 标准指标。
 */
function stringMetric(metric: FieldMetricString): FieldMetricString {
  return { status: asStatus(metric.status), value: metric.value };
}

/**
 * @brief 规范化布尔指标。
 * @param metric 原始指标。
 * @returns 标准指标。
 */
function boolMetric(metric: FieldMetricBool): FieldMetricBool {
  return { status: asStatus(metric.status), value: metric.value };
}

/**
 * @brief 规范化设备快照。
 * @param raw 原生设备信息。
 * @returns 设备快照。
 */
export function normalizeDevice(raw: DeviceRawInfo): DeviceSnapshot {
  const platform = raw.platform === 'ios' ? 'ios' : 'android';
  return {
    platform,
    brand: raw.brand,
    modelName: raw.modelName,
    modelIdentifier: raw.modelIdentifier,
    osVersion: raw.osVersion,
    buildNumber: raw.buildNumber,
    securityPatch: stringMetric(raw.securityPatch),
    cpuArch: raw.cpuArch,
    supportedAbis: [...raw.supportedAbis],
    cpuCores: raw.cpuCores,
    totalMemoryBytes: raw.totalMemoryBytes,
    availableMemoryBytes: raw.availableMemoryBytes,
    totalStorageBytes: raw.totalStorageBytes,
    availableStorageBytes: raw.availableStorageBytes,
    batteryLevel: raw.batteryLevel,
    batteryState: raw.batteryState,
    screenWidthPx: raw.screenWidthPx,
    screenHeightPx: raw.screenHeightPx,
    pixelDensity: raw.pixelDensity,
  };
}

/**
 * @brief 规范化环境快照。
 * @param raw 原生环境信息。
 * @returns 环境快照。
 */
export function normalizeEnvironment(raw: EnvironmentRawInfo): EnvironmentSnapshot {
  return {
    isEmulator: raw.isEmulator,
    isRootedOrJailbrokenHeuristic: boolMetric(raw.isRootedOrJailbrokenHeuristic),
    isDebuggerAttached: raw.isDebuggerAttached,
    isDevModeEnabled: boolMetric(raw.isDevModeEnabled),
    isLowPowerMode: raw.isLowPowerMode,
    locale: raw.locale,
    timeZone: raw.timeZone,
    utcOffsetMinutes: raw.utcOffsetMinutes,
    systemUptimeSeconds: raw.systemUptimeSeconds,
    isSandboxWritable: raw.isSandboxWritable,
  };
}

/**
 * @brief 规范化网络快照，并丢弃回环地址。
 * @param raw 原生网络信息。
 * @returns 网络快照。
 */
export function normalizeNetwork(raw: NetworkStateRawInfo): NetworkSnapshot {
  return {
    isConnected: raw.isConnected,
    connectionType: raw.connectionType,
    isExpensiveOrMetered: raw.isExpensiveOrMetered,
    isVpnActive: boolMetric(raw.isVpnActive),
    isProxyConfigured: raw.isProxyConfigured,
    proxyHost: raw.proxyHost,
    proxyPort: raw.proxyPort,
    interfaceAddresses: raw.interfaceAddresses.filter(address => !isLoopback(address)),
  };
}

/**
 * @brief 组装巡检事实。
 * @param device 设备原文。
 * @param environment 环境原文。
 * @param network 网络原文。
 * @returns 巡检事实。
 */
export function toInspectionFacts(
  device: DeviceRawInfo,
  environment: EnvironmentRawInfo,
  network: NetworkStateRawInfo,
): InspectionFacts {
  return {
    device: normalizeDevice(device),
    environment: normalizeEnvironment(environment),
    network: normalizeNetwork(network),
  };
}

/**
 * @brief 判断地址是否为回环。
 * @param address IP 文本。
 * @returns 是否为回环地址。
 */
function isLoopback(address: string): boolean {
  return address === '::1' || address.startsWith('127.');
}
