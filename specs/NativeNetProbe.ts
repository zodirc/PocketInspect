/**
 * @file specs/NativeNetProbe.ts
 * @brief Pure C++ TurboModule 契约：POSIX DNS 计时与非阻塞 TCP RTT。
 */
import type { TurboModule } from 'react-native';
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
 * @brief NativeNetProbe 模块规格。
 */
export interface Spec extends TurboModule {
  resolveDns(hosts: ReadonlyArray<string>, timeoutMs: number): Promise<ReadonlyArray<DnsProbeItem>>;
  probeTcpBatch(
    targets: ReadonlyArray<TcpTargetInput>,
    timeoutMs: number,
  ): Promise<ReadonlyArray<TcpProbeItem>>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('NativeNetProbe');
