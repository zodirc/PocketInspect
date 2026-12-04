/**
 * @file specs/NativeReportStorage.ts
 * @brief 报告、会话、记忆与配置的沙箱原子 JSON 契约。
 */
import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

/**
 * @brief 报告索引项。
 */
export interface ReportIndexItem {
  readonly id: string;
  readonly schemaVersion: number;
  readonly source: string;
  readonly title: string;
  readonly createdAtIso: string;
  readonly deviceModel: string;
  readonly osSummary: string;
  readonly overallStatus: string;
  readonly passCount: number;
  readonly warnCount: number;
  readonly failCount: number;
  readonly skipCount: number;
  readonly durationMs: number;
}

/**
 * @brief NativeReportStorage 模块规格。
 */
export interface Spec extends TurboModule {
  saveReport(summary: ReportIndexItem, reportJson: string, maxKeepCount: number): Promise<string>;
  getReportIndex(): Promise<ReadonlyArray<ReportIndexItem>>;
  getReportDetailJson(reportId: string): Promise<string | null>;
  deleteReport(reportId: string): Promise<boolean>;
  clearAllReports(): Promise<void>;
  exportReportFile(
    reportId: string,
    format: string,
    markdownContent: string | null,
  ): Promise<boolean>;
  writeJsonDocument(namespace: string, docKey: string, jsonContent: string): Promise<boolean>;
  readJsonDocument(namespace: string, docKey: string): Promise<string | null>;
  deleteJsonDocument(namespace: string, docKey: string): Promise<boolean>;
  listDocumentKeys(namespace: string): Promise<ReadonlyArray<string>>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('NativeReportStorage');
