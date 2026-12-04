/**
 * @file src/domain/capabilities/BaselineOrchestrator.ts
 * @brief 离线可用的一键并发巡检，超时后保留已采集结果。
 */

import type { NativeGateway } from '../../services/native/ports';
import { diagnosticError, type DiagnosticError } from '../../types/errors';
import type { DiagnosticReportV2, DnsProbeItem, HttpProbeItem, TcpProbeItem } from '../../types/report';
import { toInspectionFacts } from './collectors/normalize';
import { loadBuiltinRules } from './rules/loadBuiltinRules';
import { evaluateRules } from './rules/RuleEvaluator';
import { buildReport } from './report/ReportBuilder';
import { ReportRepository } from './report/ReportRepository';

/**
 * @brief 默认公网对照目标，避免访问用户业务域名。
 */
export const BASELINE_DNS_HOSTS = ['dns.google', 'one.one.one.one', 'example.com'];

/**
 * @brief 默认 TCP 对照目标。
 */
export const BASELINE_TCP_TARGETS = [
  { host: '1.1.1.1', port: 443, sampleCount: 2 },
  { host: '8.8.8.8', port: 443, sampleCount: 2 },
];

/**
 * @brief 默认 HTTPS 对照地址。
 */
export const BASELINE_HTTP_URLS = ['https://example.com', 'https://www.cloudflare.com'];

/**
 * @brief 巡检选项。
 */
export interface BaselineRunOptions {
  deadlineMs?: number;
  title?: string;
  repository?: ReportRepository;
  onHealthyBaseline?: (report: DiagnosticReportV2) => Promise<void>;
}

/**
 * @brief 在截止时间内完成采集、规则评估与归档。
 */
export class BaselineOrchestrator {
  /**
   * @brief 创建巡检编排器。
   * @param gateway 原生网关。
   */
  constructor(private readonly gateway: NativeGateway) {}

  /**
   * @brief 执行一次全面巡检。断网时跳过主动发包并标记离线。
   * @param options 截止时间与归档回调。
   * @returns 诊断报告。
   */
  async run(options: BaselineRunOptions = {}): Promise<DiagnosticReportV2> {
    const started = Date.now();
    const deadline = started + (options.deadlineMs ?? 2800);
    const errors: DiagnosticError[] = [];
    const [device, environment, network] = await Promise.all([
      this.capture(() => this.gateway.inspector.getDeviceInfo(), errors, 'device'),
      this.capture(() => this.gateway.inspector.getEnvironmentInfo(), errors, 'environment'),
      this.capture(() => this.gateway.inspector.getNetworkState(), errors, 'network'),
    ]);
    if (!device || !environment || !network) {
      throw diagnosticError('ERR_OS_RESTRICTED', '设备、环境或网络快照采集失败');
    }
    const facts = toInspectionFacts(device, environment, network);
    const probes = { dns: [] as DnsProbeItem[], tcp: [] as TcpProbeItem[], http: [] as HttpProbeItem[] };
    if (!facts.network.isConnected) {
      errors.push(diagnosticError('ERR_OFFLINE', '当前离线，已跳过主动网络探测'));
    } else if (Date.now() < deadline) {
      const remain = () => Math.max(200, deadline - Date.now());
      const [dns, tcp, http] = await Promise.all([
        this.capture(() => this.gateway.netProbe.resolveDns(BASELINE_DNS_HOSTS, remain()), errors, 'dns'),
        this.capture(
          () => this.gateway.netProbe.probeTcpBatch(BASELINE_TCP_TARGETS, remain()),
          errors,
          'tcp',
        ),
        this.capture(() => this.gateway.inspector.probeHttp(BASELINE_HTTP_URLS, remain()), errors, 'http'),
      ]);
      probes.dns = dns ?? [];
      probes.tcp = tcp ?? [];
      probes.http = http ?? [];
    } else {
      errors.push(diagnosticError('ERR_TIMEOUT', '快照采集已用尽巡检时限，跳过主动探测', true));
    }
    const evaluation = evaluateRules(loadBuiltinRules(), { ...facts, probes });
    const { report } = buildReport({
      source: 'BASELINE',
      title: options.title ?? '全面巡检',
      startedAtMs: started,
      facts,
      probes,
      ruleResults: evaluation.results,
      collectionErrors: errors,
    });
    if (options.repository) {
      await options.repository.save(report);
    }
    if (report.summary.overallStatus === 'HEALTHY' && options.onHealthyBaseline) {
      await options.onHealthyBaseline(report);
    }
    return report;
  }

  /**
   * @brief 执行采集并吞掉单点失败。
   * @param task 采集任务。
   * @param errors 错误收集器。
   * @param label 失败位置。
   * @returns 成功值或空。
   */
  private async capture<T>(
    task: () => Promise<T>,
    errors: DiagnosticError[],
    label: string,
  ): Promise<T | null> {
    try {
      return await task();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(diagnosticError('ERR_TIMEOUT', `${label} 采集失败：${message}`, true));
      return null;
    }
  }
}
