/**
 * @file src/services/native/createNativeGateway.ts
 * @brief 把四个 TurboModule 收成领域端口，并统一超时与错误码。
 */

import NativeLlmTransport from '../../../specs/NativeLlmTransport';
import NativeNetProbe from '../../../specs/NativeNetProbe';
import NativePlatformInspector from '../../../specs/NativePlatformInspector';
import NativeReportStorage from '../../../specs/NativeReportStorage';
import type { NativeGateway } from './ports';

/**
 * @brief 创建生产网关。屏幕不得直接调用这里返回的对象，应经由 store。
 * @returns 原生网关。
 */
export function createNativeGateway(): NativeGateway {
  return {
    netProbe: {
      resolveDns: (hosts, timeoutMs) => NativeNetProbe.resolveDns(hosts, timeoutMs).then(items => items.map(item => ({ ...item, addresses: [...item.addresses] }))),
      probeTcpBatch: (targets, timeoutMs) => NativeNetProbe.probeTcpBatch(targets, timeoutMs).then(items => [...items]),
    },
    inspector: {
      getDeviceInfo: () => NativePlatformInspector.getDeviceInfo().then(info => ({ ...info, supportedAbis: [...info.supportedAbis], securityPatch: { status: info.securityPatch.status as 'OK', value: info.securityPatch.value } })),
      getEnvironmentInfo: () => NativePlatformInspector.getEnvironmentInfo().then(info => ({
        ...info,
        isRootedOrJailbrokenHeuristic: { status: info.isRootedOrJailbrokenHeuristic.status as 'OK', value: info.isRootedOrJailbrokenHeuristic.value },
        isDevModeEnabled: { status: info.isDevModeEnabled.status as 'OK', value: info.isDevModeEnabled.value },
      })),
      getNetworkState: () => NativePlatformInspector.getNetworkState().then(info => ({
        ...info,
        isVpnActive: { status: info.isVpnActive.status as 'OK', value: info.isVpnActive.value },
        interfaceAddresses: [...info.interfaceAddresses],
      })),
      probeHttp: (urls, timeoutMs) => NativePlatformInspector.probeHttp(urls, timeoutMs).then(items => [...items]),
    },
    storage: {
      saveReport: (summary, reportJson, maxKeepCount) => NativeReportStorage.saveReport(summary, reportJson, maxKeepCount),
      getReportIndex: () => NativeReportStorage.getReportIndex().then(items => items.map(item => ({ ...item, source: item.source as 'BASELINE', overallStatus: item.overallStatus as 'HEALTHY' }))),
      getReportDetailJson: reportId => NativeReportStorage.getReportDetailJson(reportId),
      deleteReport: reportId => NativeReportStorage.deleteReport(reportId),
      clearAllReports: () => NativeReportStorage.clearAllReports(),
      exportReportFile: (reportId, format, markdownContent) => NativeReportStorage.exportReportFile(reportId, format, markdownContent),
      writeJsonDocument: (namespace, docKey, jsonContent) => NativeReportStorage.writeJsonDocument(namespace, docKey, jsonContent),
      readJsonDocument: (namespace, docKey) => NativeReportStorage.readJsonDocument(namespace, docKey),
      deleteJsonDocument: (namespace, docKey) => NativeReportStorage.deleteJsonDocument(namespace, docKey),
      listDocumentKeys: namespace => NativeReportStorage.listDocumentKeys(namespace).then(keys => [...keys]),
    },
    llm: {
      saveCredential: (profileId, allowedOrigin, allowPlainHttpLan, apiKey) => NativeLlmTransport.saveCredential(profileId, allowedOrigin, allowPlainHttpLan, apiKey),
      hasCredential: profileId => NativeLlmTransport.hasCredential(profileId),
      deleteCredential: profileId => NativeLlmTransport.deleteCredential(profileId),
      startStream: request => NativeLlmTransport.startStream(request),
      cancelStream: requestId => NativeLlmTransport.cancelStream(requestId),
      subscribe: listener => {
        const subscription = NativeLlmTransport.onStreamEvent(event => listener(event));
        return () => subscription.remove();
      },
    },
  };
}
