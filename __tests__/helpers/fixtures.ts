/**
 * @file __tests__/helpers/fixtures.ts
 * @brief 巡检事实与模型配置夹具。
 */

import type { ModelProviderProfile } from '../../src/types/llm';
import type { InspectionFacts } from '../../src/types/snapshot';
import type { DeviceRawInfo, EnvironmentRawInfo, NetworkStateRawInfo } from '../../src/services/native/ports';

/**
 * @brief 一台在线且健康的设备原文。
 * @param online 是否在线。
 * @returns 三份原文。
 */
export function rawDevice(online = true): {
  device: DeviceRawInfo;
  environment: EnvironmentRawInfo;
  network: NetworkStateRawInfo;
} {
  return {
    device: {
      platform: 'android',
      brand: 'Google',
      modelName: 'Pixel 9',
      modelIdentifier: 'Pixel 9',
      osVersion: '16',
      buildNumber: 'BP1A',
      securityPatch: { status: 'OK', value: '2026-10-05' },
      cpuArch: 'arm64-v8a',
      supportedAbis: ['arm64-v8a'],
      cpuCores: 8,
      totalMemoryBytes: 8 * 1024 ** 3,
      availableMemoryBytes: 3 * 1024 ** 3,
      totalStorageBytes: 128 * 1024 ** 3,
      availableStorageBytes: 40 * 1024 ** 3,
      batteryLevel: 0.8,
      batteryState: 'UNPLUGGED',
      screenWidthPx: 1080,
      screenHeightPx: 2424,
      pixelDensity: 2.75,
    },
    environment: {
      isEmulator: false,
      isRootedOrJailbrokenHeuristic: { status: 'OK', value: false },
      isDebuggerAttached: false,
      isDevModeEnabled: { status: 'OK', value: false },
      isLowPowerMode: false,
      locale: 'zh-CN',
      timeZone: 'Asia/Shanghai',
      utcOffsetMinutes: 480,
      systemUptimeSeconds: 3600,
      isSandboxWritable: true,
    },
    network: {
      isConnected: online,
      connectionType: online ? 'WIFI' : 'NONE',
      isExpensiveOrMetered: false,
      isVpnActive: { status: 'OK', value: false },
      isProxyConfigured: false,
      proxyHost: null,
      proxyPort: null,
      interfaceAddresses: online ? ['192.168.31.105'] : [],
    },
  };
}

/**
 * @brief 标准化事实。
 * @param online 是否在线。
 * @returns 巡检事实。
 */
export function facts(online = true): InspectionFacts {
  const raw = rawDevice(online);
  return {
    device: {
      ...raw.device,
      platform: 'android',
      securityPatch: raw.device.securityPatch,
    },
    environment: raw.environment,
    network: { ...raw.network, isVpnActive: raw.network.isVpnActive },
  };
}

/**
 * @brief OpenAI 兼容配置，不含密钥。
 * @returns 模型配置。
 */
export function openAiProfile(): ModelProviderProfile {
  return {
    id: 'primary',
    name: 'OpenAI Compatible',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.example.com/v1',
    modelId: 'demo-model',
    contextWindowTokens: 128000,
    maxOutputTokens: 1024,
    keyMaskPreview: 'sk-...9f2a',
    allowPlainHttpLan: false,
  };
}
