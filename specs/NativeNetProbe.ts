/**
 * @file specs/NativeNetProbe.ts
 * @brief Pure C++ TurboModule 契约：POSIX DNS 计时与非阻塞 TCP RTT。
 */
import type { CodegenTypes, TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

/**
 * @brief 单域名解析结果。
 */
export interface DnsProbeItem {
  readonly host: string;
  readonly success: boolean;
  readonly durationMs: number;
  readonly addresses: ReadonlyArray<string>;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
}

/**
 * @brief 一次 TCP 探测目标。
 */
export interface TcpTargetInput {
  readonly host: string;
  readonly port: number;
  readonly sampleCount: number;
}

/**
 * @brief 单目标 TCP 握手统计。
 */
export interface TcpProbeItem {
  readonly host: string;
  readonly port: number;
  readonly reachable: boolean;
  readonly rttMinMs: number;
  readonly rttAvgMs: number;
  readonly rttMaxMs: number;
  readonly packetLossRate: number;
  readonly errorCode: string | null;
}

/**
 * @brief 单个探测项完成后的进度。index 从 0 起。
 */
export interface ProbeProgressEvent {
  readonly requestId: string;
  readonly kind: string;
  readonly index: number;
  readonly total: number;
  readonly label: string;
}

/**
 * @brief NativeNetProbe 模块规格。requestId 放在第一位，用来区分并发批次。
 */
export interface Spec extends TurboModule {
  resolveDns(requestId: string, hosts: ReadonlyArray<string>, timeoutMs: number): Promise<ReadonlyArray<DnsProbeItem>>;
  probeTcpBatch(
    requestId: string,
    targets: ReadonlyArray<TcpTargetInput>,
    timeoutMs: number,
  ): Promise<ReadonlyArray<TcpProbeItem>>;
  readonly onProbeProgress: CodegenTypes.EventEmitter<ProbeProgressEvent>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('NativeNetProbe');
