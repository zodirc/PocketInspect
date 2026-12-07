/**
 * @file src/services/native/createNativeGateway.ts
 * @brief 把四个 TurboModule 收成领域端口，并统一超时、错误码与探测进度。
 */

import NativeLlmTransport from '../../../specs/NativeLlmTransport';
import NativeNetProbe from '../../../specs/NativeNetProbe';
import NativePlatformInspector from '../../../specs/NativePlatformInspector';
import NativeReportStorage from '../../../specs/NativeReportStorage';
import { createId } from '../../utils/ids';
import type { NativeGateway } from './ports';
import { toDiagnosticError } from './ports';
import { perfRing, timeSpan } from './perfRing';

/**
 * @brief 网关可选钩子。进度交给调用方，避免本文件依赖界面 store。
 */
export interface NativeGatewayHooks {
  onProbeProgress?: (event: { requestId: string; kind: string; index: number; total: number; label: string }) => void;
}

/**
 * @brief 创建生产网关。屏幕不得直接调用这里返回的对象，应经由 store。
 * @param hooks 进度回调。
 * @returns 原生网关。
 */
export function createNativeGateway(hooks: NativeGatewayHooks = {}): NativeGateway {
  const streamStarted = new Map<string, number>();
  const progressSub = NativeNetProbe.onProbeProgress(event => {
    try {
      hooks.onProbeProgress?.({
        requestId: event.requestId,
        kind: event.kind,
        index: event.index,
        total: event.total,
        label: event.label,
      });
    } catch {
      return;
    }
  });
  return {
    netProbe: {
      resolveDns: (hosts, timeoutMs) =>
        timeSpan(perfRing, 'bridge.netProbe.resolveDns', () =>
          guard(
            NativeNetProbe.resolveDns(createId('dns'), hosts, timeoutMs).then(items => items.map(item => ({ ...item, addresses: [...item.addresses] }))),
            'ERR_TIMEOUT',
          ),
        ),
      probeTcpBatch: (targets, timeoutMs) =>
        timeSpan(perfRing, 'bridge.netProbe.probeTcp', () =>
          guard(NativeNetProbe.probeTcpBatch(createId('tcp'), targets, timeoutMs).then(items => [...items]), 'ERR_TIMEOUT'),
        ),
    },
    inspector: {
      getDeviceInfo: () =>
        timeSpan(perfRing, 'bridge.inspector.device', () =>
          guard(
            NativePlatformInspector.getDeviceInfo().then(info => ({
              ...info,
              supportedAbis: [...info.supportedAbis],
              securityPatch: { status: info.securityPatch.status as 'OK', value: info.securityPatch.value },
            })),
            'ERR_OS_RESTRICTED',
          ),
        ),
      getEnvironmentInfo: () =>
        timeSpan(perfRing, 'bridge.inspector.environment', () =>
          guard(
            NativePlatformInspector.getEnvironmentInfo().then(info => ({
              ...info,
              isRootedOrJailbrokenHeuristic: { status: info.isRootedOrJailbrokenHeuristic.status as 'OK', value: info.isRootedOrJailbrokenHeuristic.value },
              isDevModeEnabled: { status: info.isDevModeEnabled.status as 'OK', value: info.isDevModeEnabled.value },
            })),
            'ERR_OS_RESTRICTED',
          ),
        ),
      getNetworkState: () =>
        timeSpan(perfRing, 'bridge.inspector.network', () =>
          guard(
            NativePlatformInspector.getNetworkState().then(info => ({
              ...info,
              isVpnActive: { status: info.isVpnActive.status as 'OK', value: info.isVpnActive.value },
              interfaceAddresses: [...info.interfaceAddresses],
            })),
            'ERR_OS_RESTRICTED',
          ),
        ),
      probeHttp: (urls, timeoutMs) =>
        timeSpan(perfRing, 'bridge.inspector.probeHttp', () =>
          guard(NativePlatformInspector.probeHttp(urls, timeoutMs).then(items => [...items]), 'ERR_TIMEOUT'),
        ),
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
      saveCredential: (profileId, allowedOrigin, allowPlainHttpLan, apiKey) =>
        guard(NativeLlmTransport.saveCredential(profileId, allowedOrigin, allowPlainHttpLan, apiKey), 'ERR_STORAGE_IO'),
      hasCredential: profileId => guard(NativeLlmTransport.hasCredential(profileId), 'ERR_STORAGE_IO'),
      deleteCredential: profileId => guard(NativeLlmTransport.deleteCredential(profileId), 'ERR_STORAGE_IO'),
      startStream: request => {
        streamStarted.set(request.requestId, Date.now());
        return timeSpan(perfRing, 'bridge.llm.start', () => guard(NativeLlmTransport.startStream(request), 'ERR_LLM_TIMEOUT'));
      },
      cancelStream: requestId => guard(NativeLlmTransport.cancelStream(requestId), 'ERR_LLM_TIMEOUT'),
      subscribe: listener => {
        const subscription = NativeLlmTransport.onStreamEvent(event => {
          if (event.eventType === 'CHUNK') {
            const started = streamStarted.get(event.requestId);
            if (started !== undefined) {
              streamStarted.delete(event.requestId);
              perfRing.record({
                name: 'bridge.llm.first_chunk',
                durationMs: Date.now() - started,
                ok: true,
                errorCode: null,
                at: new Date().toISOString(),
              });
            }
          }
          listener(event);
        });
        return () => subscription.remove();
      },
    },
    dispose: () => progressSub.remove(),
  };
}

/**
 * @brief 把原生拒绝转成带错误码的 Error，方便上层按码归类。
 * @param promise 原生 Promise。
 * @param fallbackCode 缺省错误码。
 * @returns 原结果，或抛出带 code 的错误。
 */
function guard<T>(promise: Promise<T>, fallbackCode: string): Promise<T> {
  return promise.catch(error => {
    const mapped = toDiagnosticError(error, fallbackCode);
    const wrapped = new Error(mapped.message) as Error & { code: string; retryable: boolean };
    wrapped.code = mapped.code;
    wrapped.retryable = mapped.retryable;
    throw wrapped;
  });
}
