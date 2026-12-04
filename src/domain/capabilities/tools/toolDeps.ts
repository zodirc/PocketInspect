/**
 * @file src/domain/capabilities/tools/toolDeps.ts
 * @brief 工具执行依赖的窄接口，避免能力层反向依赖 Agent 模块。
 */

import type { InvestigationHypothesis } from '../../../types/agent';
import type { DiagnosticReportV2 } from '../../../types/report';
import type { InspectionFacts, NetworkSnapshot } from '../../../types/snapshot';
import type { NativeGateway } from '../../../services/native/ports';
import type { ReportRepository } from '../report/ReportRepository';

/**
 * @brief 某一网络画像下的滚动基线。
 */
export interface BaselineProfile {
  sampleCount: number;
  dnsMs: number;
  tcpMs: number;
  tlsMs: number;
  availableStorageBytes: number;
}

/**
 * @brief 统计基线读写端口。
 */
export interface BaselineStore {
  profileKey(network: NetworkSnapshot): string;
  read(profileKey: string): Promise<BaselineProfile | null>;
  recordHealthy(report: DiagnosticReportV2): Promise<void>;
  summaryLine(network: NetworkSnapshot): Promise<string>;
}

/**
 * @brief 一条设备备忘。
 */
export interface DeviceNote {
  id: string;
  text: string;
  createdAtIso: string;
}

/**
 * @brief 设备备忘读写端口。
 */
export interface DeviceNoteStore {
  list(): Promise<DeviceNote[]>;
  add(text: string): Promise<DeviceNote>;
  remove(id: string): Promise<boolean>;
  clear(): Promise<void>;
}

/**
 * @brief 工具可见的会话切片。
 */
export interface ToolSessionView {
  plan: InvestigationHypothesis[];
  facts?: InspectionFacts;
}

/**
 * @brief 构造九个诊断工具所需的依赖。
 */
export interface DiagnosticToolDeps {
  gateway: NativeGateway;
  reports: ReportRepository;
  baselines: BaselineStore;
  notes: DeviceNoteStore;
  session: () => ToolSessionView;
}
