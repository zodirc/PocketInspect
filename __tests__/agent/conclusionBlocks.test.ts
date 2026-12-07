/**
 * @file __tests__/agent/conclusionBlocks.test.ts
 * @brief 结论块过滤、旧结论兼容，以及重新巡检不走继续分析。
 */

import { parseConclusion, runConclusionChoice } from '../../src/domain/agent/runner/conclusion';
import { DoomLoopGuard } from '../../src/domain/agent/runner/DoomLoopGuard';
import { probesFromArtifacts } from '../../src/domain/capabilities/report/ReportBuilder';

describe('parseConclusion blocks', () => {
  test('没有 blocks 的旧结论保持原样', () => {
    const conclusion = parseConclusion(
      '{"rootCauseTitle":"对端没有监听","confidence":"HIGH","summary":"公网探测失败可复现","verifiedEvidenceIds":[],"remediations":[{"step":"改查服务端口","scope":"SERVER_SIDE"}]}',
      [],
    );
    expect(conclusion.rootCauseTitle).toBe('对端没有监听');
    expect(conclusion.blocks).toBeUndefined();
  });

  test('非法类型和伪造证据不影响标题', () => {
    const conclusion = parseConclusion(
      JSON.stringify({
        rootCauseTitle: '链路分段偏慢',
        confidence: 'LOW',
        summary: '只引用已有证据',
        verifiedEvidenceIds: ['art_real'],
        remediations: [],
        blocks: [
          { type: 'diagram', text: '不该出现' },
          { type: 'evidence_ref', artifactId: 'art_fake' },
          { type: 'timing', artifactId: 'art_dns' },
          { type: 'evidence_ref', artifactId: 'art_real' },
          { type: 'text', text: 'x'.repeat(240) },
        ],
      }),
      ['art_real', 'art_dns'],
      {
        art_dns: { toolName: 'resolve_dns', payload: [] },
        art_real: { toolName: 'probe_http_timing', payload: [{ url: 'https://example.com' }] },
      },
    );
    expect(conclusion.rootCauseTitle).toBe('链路分段偏慢');
    expect(conclusion.blocks).toEqual([
      { type: 'evidence_ref', artifactId: 'art_real' },
      { type: 'text', text: 'x'.repeat(200) },
      { type: 'fallback', text: '部分展示块无法显示，已忽略。' },
    ]);
  });

  test('retest_baseline 只触发本地巡检', () => {
    const calls: string[] = [];
    runConclusionChoice('retest_baseline', '重新巡检', {
      runBaseline: () => calls.push('baseline'),
      openReport: () => calls.push('report'),
      continueWith: () => calls.push('model'),
    });
    expect(calls).toEqual(['baseline']);
  });
});

describe('DoomLoopGuard.replay', () => {
  test('回放两次后，下一次相同调用被拦住', () => {
    const guard = new DoomLoopGuard();
    const call = { name: 'resolve_dns', argumentsJson: '{"hosts":["example.com"]}' };
    guard.replay([call, call]);
    expect(guard.inspect('resolve_dns', { hosts: ['example.com'] }).blocked).toBe(true);
  });
});

describe('probesFromArtifacts', () => {
  test('只收集三类探针数组', () => {
    const probes = probesFromArtifacts({
      art_dns: { toolName: 'resolve_dns', payload: [{ host: 'example.com', addresses: ['1.1.1.1'], durationMs: 4, success: true }] },
      art_plan: { toolName: 'update_investigation_plan', payload: [{ hypothesis: 'dns' }] },
    });
    expect(probes).toHaveLength(1);
  });
});
