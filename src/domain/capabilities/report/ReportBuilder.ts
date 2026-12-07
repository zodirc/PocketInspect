/**
 * @file src/domain/capabilities/report/ReportBuilder.ts
 * @brief 把巡检事实、探针与规则结果组装成 V2 报告。
 */

import type { InvestigationHypothesis, RootCauseConclusion } from '../../../types/agent';
import type { DiagnosticError } from '../../../types/errors';
import type { DiagnosticReportV2, DnsProbeItem, HttpProbeItem, ReportIndexItem, TcpProbeItem } from '../../../types/report';
import type { RuleCheckResult } from '../../../types/rules';
import type { InspectionFacts } from '../../../types/snapshot';
import { createId } from '../../../utils/ids';
import { healthScore, overallStatus } from '../rules/RuleEvaluator';

/**
 * @brief 应用版本，写入报告以便对照。
 */
export const APP_VERSION = '2.0.0';

/**
 * @brief 组装报告所需的输入。
 */
export interface BuildReportInput {
  source: DiagnosticReportV2['source'];
  title: string;
  startedAtMs: number;
  facts: InspectionFacts;
  probes: { dns: DnsProbeItem[]; tcp: TcpProbeItem[]; http: HttpProbeItem[] };
  ruleResults: RuleCheckResult[];
  collectionErrors: DiagnosticError[];
  agentInvestigation?: DiagnosticReportV2['agentInvestigation'];
  id?: string;
  createdAtIso?: string;
}

/**
 * @brief 生成 V2 报告与对应索引项。
 * @param input 巡检产物。
 * @returns 报告与索引。
 */
export function buildReport(input: BuildReportInput): { report: DiagnosticReportV2; index: ReportIndexItem } {
  const counts = countStatuses(input.ruleResults);
  const status = overallStatus(input.ruleResults);
  const createdAtIso = input.createdAtIso ?? new Date().toISOString();
  const id = input.id ?? createId('rpt');
  const report: DiagnosticReportV2 = {
    schemaVersion: 2,
    id,
    source: input.source,
    title: input.title,
    createdAtIso,
    durationMs: Math.max(0, Date.now() - input.startedAtMs),
    appVersion: APP_VERSION,
    summary: {
      overallStatus: status,
      score: healthScore(input.ruleResults),
      counts,
    },
    facts: input.facts,
    probes: input.probes,
    ruleResults: input.ruleResults,
    agentInvestigation: input.agentInvestigation,
    collectionErrors: input.collectionErrors,
  };
  return { report, index: toIndexItem(report) };
}

/**
 * @brief 从报告投影索引项。
 * @param report 完整报告。
 * @returns 索引项。
 */
export function toIndexItem(report: DiagnosticReportV2): ReportIndexItem {
  return {
    id: report.id,
    schemaVersion: report.schemaVersion,
    source: report.source,
    title: report.title,
    createdAtIso: report.createdAtIso,
    deviceModel: report.facts.device.modelName,
    osSummary: `${report.facts.device.platform} ${report.facts.device.osVersion}`,
    overallStatus: report.summary.overallStatus,
    passCount: report.summary.counts.PASS,
    warnCount: report.summary.counts.WARN,
    failCount: report.summary.counts.FAIL,
    skipCount: report.summary.counts.SKIP,
    durationMs: report.durationMs,
  };
}

/**
 * @brief 从会话证据里抽出可并入报告的 DNS、TCP 与 HTTP 结果。
 * @param artifacts 会话证据表。
 * @returns 额外探针。计划类工具不会被收进来。
 */
export function probesFromArtifacts(
  artifacts: Record<string, { toolName: string; payload: unknown }>,
): Array<DnsProbeItem | TcpProbeItem | HttpProbeItem> {
  const extra: Array<DnsProbeItem | TcpProbeItem | HttpProbeItem> = [];
  for (const artifact of Object.values(artifacts)) {
    if (!Array.isArray(artifact.payload)) {
      continue;
    }
    if (artifact.toolName === 'resolve_dns') {
      extra.push(...artifact.payload.filter(isDnsProbe));
    } else if (artifact.toolName === 'probe_tcp_connectivity') {
      extra.push(...artifact.payload.filter(isTcpProbe));
    } else if (artifact.toolName === 'probe_http_timing') {
      extra.push(...artifact.payload.filter(isHttpProbe));
    }
  }
  return extra;
}

/**
 * @brief 判断一条证据是否是 DNS 结果。
 * @param value 数组元素。
 * @returns 是否可当作 DNS 探针。
 */
function isDnsProbe(value: unknown): value is DnsProbeItem {
  return Boolean(value && typeof value === 'object' && 'host' in value && 'addresses' in value && 'durationMs' in value);
}

/**
 * @brief 判断一条证据是否是 TCP 结果。
 * @param value 数组元素。
 * @returns 是否可当作 TCP 探针。
 */
function isTcpProbe(value: unknown): value is TcpProbeItem {
  return Boolean(value && typeof value === 'object' && 'host' in value && 'rttAvgMs' in value && 'port' in value);
}

/**
 * @brief 判断一条证据是否是 HTTP 计时结果。
 * @param value 数组元素。
 * @returns 是否可当作 HTTP 探针。
 */
function isHttpProbe(value: unknown): value is HttpProbeItem {
  return Boolean(value && typeof value === 'object' && 'url' in value && 'ttfbDurationMs' in value);
}

/**
 * @brief 把 Agent 结论并入已有快照，生成正式报告草稿。
 * @param sessionId 会话标识。
 * @param modelSummary 不含凭据的模型摘要。
 * @param hypotheses 假设树。
 * @param extraProbes 会话中追加的探针。
 * @param conclusion 根因结论。
 * @returns 报告构建输入的 Agent 段。
 */
export function agentInvestigationBlock(
  sessionId: string,
  modelSummary: string,
  hypotheses: InvestigationHypothesis[],
  extraProbes: Array<DnsProbeItem | TcpProbeItem | HttpProbeItem>,
  conclusion: RootCauseConclusion,
): NonNullable<DiagnosticReportV2['agentInvestigation']> {
  return { sessionId, modelSummary, hypotheses, extraProbes, conclusion };
}

/**
 * @brief 统计四种状态的数量。
 * @param results 规则结果。
 * @returns 计数表。
 */
function countStatuses(results: readonly RuleCheckResult[]): Record<'PASS' | 'WARN' | 'FAIL' | 'SKIP', number> {
  const counts = { PASS: 0, WARN: 0, FAIL: 0, SKIP: 0 };
  for (const result of results) {
    counts[result.status] += 1;
  }
  return counts;
}
