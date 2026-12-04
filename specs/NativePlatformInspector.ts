/**
 * @file specs/NativePlatformInspector.ts
 * @brief 平台硬件、环境、网络路径与系统栈 HTTPS 分段计时契约。
 */
import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

/**
 * @brief 带采集状态的字符串字段。
 */
export interface FieldMetricString {
  readonly status: string;
  readonly value: string | null;
}

/**
 * @brief 带采集状态的布尔字段。
 */
export interface FieldMetricBool {
  readonly status: string;
  readonly value: boolean | null;
}

/**
 * @brief 设备原始信息。
 */
export interface DeviceRawInfo {
  readonly platform: string;
  readonly brand: string;
  readonly modelName: string;
  readonly modelIdentifier: string;
  readonly osVersion: string;
  readonly buildNumber: string;
  readonly securityPatch: FieldMetricString;
  readonly cpuArch: string;
  readonly supportedAbis: ReadonlyArray<string>;
  readonly cpuCores: number;
  readonly totalMemoryBytes: number;
  readonly availableMemoryBytes: number;
  readonly totalStorageBytes: number;
  readonly availableStorageBytes: number;
  readonly batteryLevel: number;
  readonly batteryState: string;
  readonly screenWidthPx: number;
  readonly screenHeightPx: number;
  readonly pixelDensity: number;
}

/**
 * @brief 运行环境原始信息。
 */
export interface EnvironmentRawInfo {
  readonly isEmulator: boolean;
  readonly isRootedOrJailbrokenHeuristic: FieldMetricBool;
  readonly isDebuggerAttached: boolean;
  readonly isDevModeEnabled: FieldMetricBool;
  readonly isLowPowerMode: boolean;
  readonly locale: string;
  readonly timeZone: string;
  readonly utcOffsetMinutes: number;
  readonly systemUptimeSeconds: number;
  readonly isSandboxWritable: boolean;
}

/**
 * @brief 网络路径原始信息，不含 Wi-Fi 标识。
 */
export interface NetworkStateRawInfo {
  readonly isConnected: boolean;
  readonly connectionType: string;
  readonly isExpensiveOrMetered: boolean;
  readonly isVpnActive: FieldMetricBool;
  readonly isProxyConfigured: boolean;
  readonly proxyHost: string | null;
  readonly proxyPort: number | null;
  readonly interfaceAddresses: ReadonlyArray<string>;
}

/**
 * @brief HTTP 探测原始结果。
 */
export interface HttpProbeItem {
  readonly url: string;
  readonly reachable: boolean;
  readonly statusCode: number;
  readonly protocol: string | null;
  readonly tlsVersion: string | null;
  readonly dnsDurationMs: number;
  readonly tcpDurationMs: number;
  readonly tlsDurationMs: number;
  readonly ttfbDurationMs: number;
  readonly totalDurationMs: number;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
}

/**
 * @brief NativePlatformInspector 模块规格。
 */
export interface Spec extends TurboModule {
  getDeviceInfo(): Promise<DeviceRawInfo>;
  getEnvironmentInfo(): Promise<EnvironmentRawInfo>;
  getNetworkState(): Promise<NetworkStateRawInfo>;
  probeHttp(urls: ReadonlyArray<string>, timeoutMs: number): Promise<ReadonlyArray<HttpProbeItem>>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('NativePlatformInspector');
