/**
 * @file src/types/snapshot.ts
 * @brief 设备、环境与网络快照的标准化领域模型。
 */

/**
 * @brief 平台字段采集状态。
 */
export type FieldStatus = 'OK' | 'UNSUPPORTED_BY_OS' | 'PERMISSION_DENIED' | 'ERROR';

/**
 * @brief 带降级状态的字符串指标。
 */
export interface FieldMetricString {
  status: FieldStatus;
  value: string | null;
}

/**
 * @brief 带降级状态的布尔指标。
 */
export interface FieldMetricBool {
  status: FieldStatus;
  value: boolean | null;
}

/**
 * @brief 标准化设备快照。
 */
export interface DeviceSnapshot {
  platform: 'android' | 'ios';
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
  batteryState: 'CHARGING' | 'UNPLUGGED' | 'FULL' | 'UNKNOWN' | string;
  screenWidthPx: number;
  screenHeightPx: number;
  pixelDensity: number;
}

/**
 * @brief 标准化环境快照。
 */
export interface EnvironmentSnapshot {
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
 * @brief 标准化网络路径快照，不包含 Wi-Fi SSID / BSSID。
 */
export interface NetworkSnapshot {
  isConnected: boolean;
  connectionType: 'WIFI' | 'CELLULAR' | 'ETHERNET' | 'NONE' | 'UNKNOWN' | string;
  isExpensiveOrMetered: boolean;
  isVpnActive: FieldMetricBool;
  isProxyConfigured: boolean;
  proxyHost: string | null;
  proxyPort: number | null;
  interfaceAddresses: string[];
}

/**
 * @brief 一次巡检采集到的事实集合。
 */
export interface InspectionFacts {
  device: DeviceSnapshot;
  environment: EnvironmentSnapshot;
  network: NetworkSnapshot;
}
