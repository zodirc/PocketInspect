/**
 * @file src/domain/capabilities/report/importReport.ts
 * @brief 把用户导入的诊断 JSON 或本应用 Markdown 收成 V2 报告。失败不进入模型。
 */

import { z } from 'zod';
import type { DiagnosticReportV2 } from '../../../types/report';

const IMPORT_ERROR = '不是本应用报告';

const importedReportSchema = z
  .object({
    schemaVersion: z.literal(2),
    id: z.string().min(1),
    source: z.enum(['BASELINE', 'AGENT_INVESTIGATION']),
    title: z.string(),
    createdAtIso: z.string(),
    durationMs: z.number(),
    appVersion: z.string(),
    summary: z.object({
      overallStatus: z.enum(['HEALTHY', 'WARNING', 'CRITICAL']),
      score: z.number(),
      counts: z.object({
        PASS: z.number(),
        WARN: z.number(),
        FAIL: z.number(),
        SKIP: z.number(),
      }),
    }),
    facts: z.record(z.unknown()),
    probes: z.object({
      dns: z.array(z.unknown()),
      tcp: z.array(z.unknown()),
      http: z.array(z.unknown()),
    }),
    ruleResults: z.array(z.unknown()),
    collectionErrors: z.array(z.unknown()),
  })
  .passthrough();

/**
 * @brief 导入结果。失败时文案固定，调用方不要把原文送给模型。
 */
export type ImportedReport = { report: DiagnosticReportV2 } | { error: typeof IMPORT_ERROR };

/**
 * @brief 解析本应用导出的 JSON，或带原始报告代码块的 Markdown。
 * @param raw 文件文本。
 * @returns 报告或固定错误。
 */
export function parseImportedReport(raw: string): ImportedReport {
  const json = extractJson(raw);
  if (!json) {
    return { error: IMPORT_ERROR };
  }
  const parsed = importedReportSchema.safeParse(json);
  if (!parsed.success) {
    return { error: IMPORT_ERROR };
  }
  return { report: parsed.data as unknown as DiagnosticReportV2 };
}

/**
 * @brief 从整段 JSON 或 Markdown 代码块里取出对象。
 * @param raw 文件文本。
 * @returns 对象或空。
 */
function extractJson(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = /```json\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced?.[1] ?? (trimmed.startsWith('{') ? trimmed : '');
  if (!candidate) {
    return null;
  }
  try {
    return JSON.parse(candidate) as unknown;
  } catch {
    return null;
  }
}
