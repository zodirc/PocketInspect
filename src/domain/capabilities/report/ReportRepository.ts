/**
 * @file src/domain/capabilities/report/ReportRepository.ts
 * @brief 报告归档、检索与 JSON / Markdown 导出。
 */

import type { ReportStoragePort } from '../../../services/native/ports';
import type { DiagnosticReportV2, OverallStatus, ReportIndexItem } from '../../../types/report';
import { renderReportMarkdown } from './MarkdownExporter';
import { toIndexItem } from './ReportBuilder';

/**
 * @brief 默认保留的报告份数。
 */
export const DEFAULT_REPORT_KEEP = 100;

/**
 * @brief 历史检索条件。
 */
export interface ReportQuery {
  status?: OverallStatus;
  sinceIso?: string;
  untilIso?: string;
  reportId?: string;
}

/**
 * @brief 基于沙箱存储的报告仓库。
 */
export class ReportRepository {
  /**
   * @brief 创建报告仓库。
   * @param storage 存储端口。
   * @param maxKeepCount 最大保留份数。
   */
  constructor(
    private readonly storage: ReportStoragePort,
    private readonly maxKeepCount = DEFAULT_REPORT_KEEP,
  ) {}

  /**
   * @brief 保存完整报告。
   * @param report 诊断报告。
   * @returns 报告标识。
   */
  async save(report: DiagnosticReportV2): Promise<string> {
    return this.storage.saveReport(toIndexItem(report), JSON.stringify(report), this.maxKeepCount);
  }

  /**
   * @brief 读取报告索引。
   * @returns 索引列表。
   */
  async list(): Promise<ReportIndexItem[]> {
    return this.storage.getReportIndex();
  }

  /**
   * @brief 按条件筛选索引。
   * @param query 检索条件。
   * @returns 命中的索引。
   */
  async query(query: ReportQuery): Promise<ReportIndexItem[]> {
    const index = await this.list();
    return index.filter(item => {
      if (query.reportId && item.id !== query.reportId) {
        return false;
      }
      if (query.status && item.overallStatus !== query.status) {
        return false;
      }
      if (query.sinceIso && item.createdAtIso < query.sinceIso) {
        return false;
      }
      if (query.untilIso && item.createdAtIso > query.untilIso) {
        return false;
      }
      return true;
    });
  }

  /**
   * @brief 读取完整报告。
   * @param reportId 报告标识。
   * @returns 报告或空。
   */
  async get(reportId: string): Promise<DiagnosticReportV2 | null> {
    const json = await this.storage.getReportDetailJson(reportId);
    if (!json) {
      return null;
    }
    return JSON.parse(json) as DiagnosticReportV2;
  }

  /**
   * @brief 删除报告。
   * @param reportId 报告标识。
   * @returns 是否删除成功。
   */
  async delete(reportId: string): Promise<boolean> {
    return this.storage.deleteReport(reportId);
  }

  /**
   * @brief 导出报告。Markdown 由本层生成后交给系统分享。
   * @param reportId 报告标识。
   * @param format json 或 md。
   * @returns 是否导出成功。
   */
  async export(reportId: string, format: 'json' | 'md'): Promise<boolean> {
    const report = await this.get(reportId);
    if (!report) {
      return false;
    }
    const markdown = format === 'md' ? renderReportMarkdown(report) : null;
    return this.storage.exportReportFile(reportId, format, markdown);
  }
}
