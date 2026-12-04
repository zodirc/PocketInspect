/**
 * @file src/services/native/memoryStorage.ts
 * @brief 内存版沙箱存储，供单测与无原生环境的逻辑回放使用。
 */

import type { ReportIndexItem } from '../../types/report';
import type { ReportStoragePort } from './ports';

const NAMESPACES = new Set(['sessions', 'memory', 'config']);

/**
 * @brief 进程内原子文档存储，报告按容量 FIFO 淘汰。
 */
export class MemoryReportStorage implements ReportStoragePort {
  private reports = new Map<string, { summary: ReportIndexItem; json: string }>();
  private docs = new Map<string, Map<string, string>>();
  readonly exports: Array<{ reportId: string; format: string; markdown: string | null }> = [];

  /**
   * @brief 保存报告并按上限淘汰最旧记录。
   * @param summary 索引摘要。
   * @param reportJson 报告正文。
   * @param maxKeepCount 最大保留份数。
   * @returns 报告标识。
   */
  async saveReport(summary: ReportIndexItem, reportJson: string, maxKeepCount: number): Promise<string> {
    this.reports.set(summary.id, { summary, json: reportJson });
    const ordered = [...this.reports.values()].sort((a, b) =>
      a.summary.createdAtIso.localeCompare(b.summary.createdAtIso),
    );
    while (ordered.length > maxKeepCount) {
      const oldest = ordered.shift();
      if (oldest) {
        this.reports.delete(oldest.summary.id);
      }
    }
    return summary.id;
  }

  /**
   * @brief 按创建时间倒序返回索引。
   * @returns 报告索引。
   */
  async getReportIndex(): Promise<ReportIndexItem[]> {
    return [...this.reports.values()]
      .map(item => item.summary)
      .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
  }

  /**
   * @brief 读取报告正文。
   * @param reportId 报告标识。
   * @returns JSON 文本或空。
   */
  async getReportDetailJson(reportId: string): Promise<string | null> {
    return this.reports.get(reportId)?.json ?? null;
  }

  /**
   * @brief 删除一份报告。
   * @param reportId 报告标识。
   * @returns 是否删除成功。
   */
  async deleteReport(reportId: string): Promise<boolean> {
    return this.reports.delete(reportId);
  }

  /**
   * @brief 清空全部报告。
   */
  async clearAllReports(): Promise<void> {
    this.reports.clear();
  }

  /**
   * @brief 记录一次导出请求。
   * @param reportId 报告标识。
   * @param format 导出格式。
   * @param markdownContent Markdown 正文。
   * @returns 报告存在时为真。
   */
  async exportReportFile(
    reportId: string,
    format: string,
    markdownContent: string | null,
  ): Promise<boolean> {
    if (!this.reports.has(reportId)) {
      return false;
    }
    this.exports.push({ reportId, format, markdown: markdownContent });
    return true;
  }

  /**
   * @brief 写入命名空间文档。
   * @param namespace 命名空间。
   * @param docKey 文档键。
   * @param jsonContent JSON 正文。
   * @returns 是否写入成功。
   */
  async writeJsonDocument(namespace: string, docKey: string, jsonContent: string): Promise<boolean> {
    this.assertNamespace(namespace);
    const bucket = this.bucket(namespace);
    bucket.set(docKey, jsonContent);
    return true;
  }

  /**
   * @brief 读取命名空间文档。
   * @param namespace 命名空间。
   * @param docKey 文档键。
   * @returns JSON 文本或空。
   */
  async readJsonDocument(namespace: string, docKey: string): Promise<string | null> {
    this.assertNamespace(namespace);
    return this.bucket(namespace).get(docKey) ?? null;
  }

  /**
   * @brief 删除命名空间文档。
   * @param namespace 命名空间。
   * @param docKey 文档键。
   * @returns 是否删除成功。
   */
  async deleteJsonDocument(namespace: string, docKey: string): Promise<boolean> {
    this.assertNamespace(namespace);
    return this.bucket(namespace).delete(docKey);
  }

  /**
   * @brief 列出命名空间下的文档键。
   * @param namespace 命名空间。
   * @returns 文档键列表。
   */
  async listDocumentKeys(namespace: string): Promise<string[]> {
    this.assertNamespace(namespace);
    return [...this.bucket(namespace).keys()];
  }

  /**
   * @brief 取得或创建命名空间桶。
   * @param namespace 命名空间。
   * @returns 文档映射。
   */
  private bucket(namespace: string): Map<string, string> {
    let found = this.docs.get(namespace);
    if (!found) {
      found = new Map();
      this.docs.set(namespace, found);
    }
    return found;
  }

  /**
   * @brief 拒绝未授权的命名空间。
   * @param namespace 命名空间。
   */
  private assertNamespace(namespace: string): void {
    if (!NAMESPACES.has(namespace)) {
      throw new Error(`ERR_STORAGE_IO: 命名空间不允许 ${namespace}`);
    }
  }
}
