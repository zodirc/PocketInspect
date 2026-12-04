/**
 * @file src/types/report.ts
 * @brief 兼容基线巡检与 Agent 归因的 V2 诊断报告。
 */

import type { InvestigationHypothesis, RootCauseConclusion } from './agent';
import type { DiagnosticError } from './errors';
import type { RuleCheckResult } from './rules';
import type { InspectionFacts } from './snapshot';

/**
 * @brief 报告总体健康状态。
 */
export type OverallStatus = 'HEALTHY' | 'WARNING' | 'CRITICAL';

/**
 * @brief 报告来源。
 */
export type ReportSource = 'BASELINE' | 'AGENT_INVESTIGATION';

/**
 * @brief DNS 探测条目。
 */
export interface DnsProbeItem {
  host: string;
  success: boolean;
  durationMs: number;
  addresses: string[];
  errorCode: string | null;
  errorMessage: string | null;
}

/**
 * @brief TCP 探测输入。
 */
export interface TcpTargetInput {
  host: string;
  port: number;
  sampleCount: number;
}

/**
 * @brief TCP 握手探测条目。
 */
export interface TcpProbeItem {
  host: string;
  port: number;
  reachable: boolean;
  rttMinMs: number;
  rttAvgMs: number;
  rttMaxMs: number;
  packetLossRate: number;
  errorCode: string | null;
}

/**
 * @brief HTTP 分段计时条目。
 */
export interface HttpProbeItem {
  url: string;
  reachable: boolean;
  statusCode: number;
  protocol: string | null;
  tlsVersion: string | null;
  dnsDurationMs: number;
  tcpDurationMs: number;
  tlsDurationMs: number;
  ttfbDurationMs: number;
  totalDurationMs: number;
  errorCode: string | null;
  errorMessage: string | null;
}

/**
 * @brief 报告索引摘要，与原生存储契约对齐。
 */
export interface ReportIndexItem {
  id: string;
  schemaVersion: number;
  source: ReportSource;
  title: string;
  createdAtIso: string;
  deviceModel: string;
  osSummary: string;
  overallStatus: OverallStatus;
  passCount: number;
  warnCount: number;
  failCount: number;
  skipCount: number;
  durationMs: number;
}

/**
 * @brief V2 统一诊断报告。
 */
export interface DiagnosticReportV2 {
  schemaVersion: 2;
  id: string;
  source: ReportSource;
  title: string;
  createdAtIso: string;
  durationMs: number;
  appVersion: string;
  summary: {
    overallStatus: OverallStatus;
    score: number;
    counts: Record<'PASS' | 'WARN' | 'FAIL' | 'SKIP', number>;
  };
  facts: InspectionFacts;
  probes: {
    dns: DnsProbeItem[];
    tcp: TcpProbeItem[];
    http: HttpProbeItem[];
  };
  ruleResults: RuleCheckResult[];
  agentInvestigation?: {
    sessionId: string;
    modelSummary: string;
    hypotheses: InvestigationHypothesis[];
    extraProbes: Array<DnsProbeItem | TcpProbeItem | HttpProbeItem>;
    conclusion: RootCauseConclusion;
  };
  collectionErrors: DiagnosticError[];
}
