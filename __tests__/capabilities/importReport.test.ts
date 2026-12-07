/**
 * @file __tests__/capabilities/importReport.test.ts
 * @brief 导入诊断文件：合法 JSON / Markdown 可还原，其他文本拒绝。
 */

import { renderReportMarkdown } from '../../src/domain/capabilities/report/MarkdownExporter';
import { parseImportedReport } from '../../src/domain/capabilities/report/importReport';
import type { DiagnosticReportV2 } from '../../src/types/report';

const report = {
  schemaVersion: 2,
  id: 'rpt_import',
  source: 'BASELINE',
  title: '导入样本',
  createdAtIso: '2026-12-07T00:00:00.000Z',
  durationMs: 10,
  appVersion: '2.0.0',
  summary: { overallStatus: 'HEALTHY', score: 100, counts: { PASS: 1, WARN: 0, FAIL: 0, SKIP: 0 } },
  facts: {
    device: { modelName: 'test', platform: 'android', osVersion: '14' },
    network: { connectionType: 'WIFI', isConnected: true },
  },
  probes: { dns: [], tcp: [], http: [] },
  ruleResults: [],
  collectionErrors: [],
} as unknown as DiagnosticReportV2;

describe('parseImportedReport', () => {
  test('JSON 与带原始报告的 Markdown 可以还原，无关文本被拒绝', () => {
    expect(parseImportedReport(JSON.stringify(report))).toMatchObject({ report: { id: 'rpt_import' } });
    expect(parseImportedReport(renderReportMarkdown(report))).toMatchObject({ report: { title: '导入样本' } });
    expect(parseImportedReport('# 不是报告')).toEqual({ error: '不是本应用报告' });
  });
});
