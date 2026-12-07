/**
 * @file __tests__/capabilities/memoryAndReport.test.ts
 * @brief 基线滑动平均、备忘上限、报告导出与错误分类。
 */

import { DiagnosticMemoryManager } from '../../src/domain/agent/memory/DiagnosticMemoryManager';
import type { DiagnosticSession } from '../../src/types/agent';
import { anchoredSummarize, microCompact } from '../../src/domain/agent/context/Compactor';
import { renderReportMarkdown } from '../../src/domain/capabilities/report/MarkdownExporter';
import { ReportRepository } from '../../src/domain/capabilities/report/ReportRepository';
import { buildReport } from '../../src/domain/capabilities/report/ReportBuilder';
import { classifyHttpFailure } from '../../src/domain/llm/LlmClientError';
import { MemoryReportStorage } from '../../src/services/native/memoryStorage';
import { facts } from '../helpers/fixtures';
import { evaluateRules } from '../../src/domain/capabilities/rules/RuleEvaluator';
import { loadBuiltinRules } from '../../src/domain/capabilities/rules/loadBuiltinRules';

describe('记忆、报告与错误分类', () => {
  /**
   * @brief 健康报告会按网络画像做指数滑动平均，备忘超过 200 字会被拒绝。
   */
  test('基线更新与备忘容量', async () => {
    const storage = new MemoryReportStorage();
    const memory = new DiagnosticMemoryManager(storage);
    const evaluation = evaluateRules(loadBuiltinRules(), { ...facts(true), probes: { http: [{ reachable: true, tlsDurationMs: 100 }] } });
    const { report } = buildReport({
      source: 'BASELINE',
      title: '健康样本',
      startedAtMs: Date.now(),
      facts: facts(true),
      probes: {
        dns: [{ host: 'example.com', success: true, durationMs: 20, addresses: ['1.1.1.1'], errorCode: null, errorMessage: null }],
        tcp: [{ host: '1.1.1.1', port: 443, reachable: true, rttMinMs: 10, rttAvgMs: 12, rttMaxMs: 14, packetLossRate: 0, errorCode: null }],
        http: [
          {
            url: 'https://example.com',
            reachable: true,
            statusCode: 200,
            protocol: 'h2',
            tlsVersion: 'TLSv1.3',
            dnsDurationMs: 5,
            tcpDurationMs: 6,
            tlsDurationMs: 40,
            ttfbDurationMs: 8,
            totalDurationMs: 70,
            errorCode: null,
            errorMessage: null,
          },
        ],
      },
      ruleResults: evaluation.results.map(item => (item.status === 'FAIL' || item.status === 'WARN' ? { ...item, status: 'PASS' as const, reason: 'PASS' } : item)),
      collectionErrors: [],
    });
    expect(report.summary.overallStatus).toBe('HEALTHY');
    await memory.recordHealthy(report);
    const key = memory.profileKey(report.facts.network);
    const profile = await memory.read(key);
    expect(profile?.dnsMs).toBe(20);
    expect(await memory.summaryLine(report.facts.network)).toContain(key);
    const note = await memory.add('家庭网关走旁路由');
    expect((await memory.list()).map(item => item.id)).toContain(note.id);
    await expect(memory.add('字'.repeat(201))).rejects.toThrow('200');
    expect(await memory.remove(note.id)).toBe(true);
    await memory.clear();
    expect(await memory.list()).toEqual([]);
    const markdown = renderReportMarkdown(report);
    expect(markdown).toContain('健康样本');
    const repository = new ReportRepository(storage, 1);
    await repository.save(report);
    const second = { ...report, id: 'rpt_newer', createdAtIso: '2099-01-01T00:00:00.000Z' };
    await repository.save(second);
    expect(await repository.list()).toHaveLength(1);
    expect(await repository.export('rpt_newer', 'md')).toBe(true);
    expect(storage.exports[0]?.format).toBe('md');
  });

  test('历史摘要不采用证据里的同名字段', async () => {
    const memory = new DiagnosticMemoryManager(new MemoryReportStorage());
    const session = {
      id: 'sess_list',
      title: '含"引号"',
      phase: 'COMPLETED',
      messages: [{ id: 'msg', role: 'user', content: '{"id":"not-session","title":"证据标题"}', createdAtIso: 't' }],
      artifacts: {},
      plan: [],
      grants: [],
      pendingSteer: [],
      pendingApprovals: [],
      usage: { inputTokens: 0, outputTokens: 0 },
      iteration: 0,
      interrupted: false,
      reportId: 'rpt_saved',
      createdAtIso: '2026-12-07T00:00:00.000Z',
      updatedAtIso: '2026-12-07T00:00:01.000Z',
    } as DiagnosticSession;
    await memory.saveSession(session);
    await expect(memory.listSessions()).resolves.toEqual([
      {
        id: 'sess_list',
        title: '含"引号"',
        phase: 'COMPLETED',
        updatedAtIso: '2026-12-07T00:00:01.000Z',
        reportId: 'rpt_saved',
      },
    ]);
  });

  /**
   * @brief 终态错误不重试，限流与上下文超限能被识别。
   */
  test('错误分类与锚定摘要章节', async () => {
    expect(classifyHttpFailure(401, null, 'no').code).toBe('ERR_LLM_AUTH');
    expect(classifyHttpFailure(401, null, 'no').retryable).toBe(false);
    expect(classifyHttpFailure(429, 'ERR_LLM_RATE_LIMIT', 'slow').retryable).toBe(true);
    expect(classifyHttpFailure(400, null, 'context_length_exceeded').code).toBe('ERR_LLM_CONTEXT_OVERFLOW');
    const summary = await anchoredSummarize(
      [{ id: 'u', role: 'user', content: '排查 example.com', createdAtIso: 't' }],
      '旧摘要',
      async prompt => {
        expect(prompt).toContain('排查目标');
        expect(prompt).toContain('旧摘要');
        return '排查目标\nexample.com\n已证实环境事实\n无\n已排除假设\n无\n待验证线索\n无';
      },
    );
    expect(summary).toContain('已证实环境事实');
    expect(microCompact([]).length).toBe(0);
  });
});
