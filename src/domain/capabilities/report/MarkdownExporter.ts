/**
 * @file src/domain/capabilities/report/MarkdownExporter.ts
 * @brief 把 V2 报告渲染为可分享的 Markdown。
 */

import type { DiagnosticReportV2 } from '../../../types/report';

/**
 * @brief 导出诊断报告 Markdown。
 * @param report 诊断报告。
 * @returns Markdown 文本。
 */
export function renderReportMarkdown(report: DiagnosticReportV2): string {
  const lines: string[] = [];
  lines.push(`# ${report.title}`);
  lines.push('');
  lines.push(`- 状态：${report.summary.overallStatus}`);
  lines.push(`- 健康分：${report.summary.score}`);
  lines.push(`- 时间：${report.createdAtIso}`);
  lines.push(`- 耗时：${report.durationMs} ms`);
  lines.push(`- 设备：${report.facts.device.modelName} / ${report.facts.device.platform} ${report.facts.device.osVersion}`);
  lines.push(`- 网络：${report.facts.network.connectionType} / connected=${report.facts.network.isConnected}`);
  lines.push('');
  lines.push('## 规则结果');
  lines.push('');
  for (const rule of report.ruleResults) {
    lines.push(`- [${rule.status}] ${rule.title}：${rule.reason}`);
  }
  lines.push('');
  lines.push('## 探针');
  lines.push('');
  for (const item of report.probes.dns) {
    lines.push(`- DNS ${item.host}：${item.success ? item.addresses.join(', ') : item.errorCode} (${item.durationMs} ms)`);
  }
  for (const item of report.probes.tcp) {
    lines.push(`- TCP ${item.host}:${item.port}：rtt=${item.rttAvgMs} ms loss=${item.packetLossRate}`);
  }
  for (const item of report.probes.http) {
    lines.push(
      `- HTTP ${item.url}：status=${item.statusCode} tls=${item.tlsVersion ?? '-'} total=${item.totalDurationMs} ms`,
    );
  }
  if (report.agentInvestigation) {
    lines.push('');
    lines.push('## 排障结论');
    lines.push('');
    lines.push(`- 模型：${report.agentInvestigation.modelSummary}`);
    lines.push(`- 根因：${report.agentInvestigation.conclusion.rootCauseTitle}`);
    lines.push(`- 置信度：${report.agentInvestigation.conclusion.confidence}`);
    lines.push('');
    lines.push(report.agentInvestigation.conclusion.summary);
    lines.push('');
    lines.push('### 修复建议');
    for (const step of report.agentInvestigation.conclusion.remediations) {
      lines.push(`- (${step.scope}) ${step.step}`);
    }
  }
  lines.push('');
  lines.push('## 原始报告');
  lines.push('');
  lines.push('```json');
  lines.push(JSON.stringify(report));
  lines.push('```');
  lines.push('');
  return lines.join('\n');
}
