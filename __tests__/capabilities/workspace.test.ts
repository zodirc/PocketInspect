/**
 * @file __tests__/capabilities/workspace.test.ts
 * @brief 工作台规划：默认顺序、隐藏、置顶和非法配置。
 */

import { parseWorkspacePrefs, planWorkspace } from '../../src/domain/capabilities/workspace/planWorkspace';

describe('planWorkspace', () => {
  test('没有报告时给出巡检和快捷意图，有未完成会话时置顶恢复块', () => {
    const blocks = planWorkspace({
      hasReport: false,
      hasHttp: false,
      hasDns: false,
      hasTcp: false,
      failingRules: [],
      hasSession: true,
      phase: 'FAILED',
      prefs: null,
    });
    expect(blocks.map(block => block.type)).toEqual(['resume_session', 'baseline_action', 'quick_intent']);
  });

  test('失败规则最多三张，严重失败排在前面，隐藏后再稳定置顶', () => {
    const blocks = planWorkspace({
      hasReport: true,
      hasHttp: true,
      hasDns: true,
      hasTcp: false,
      failingRules: [
        { ruleId: 'warn', status: 'WARN', severity: 'WARNING' },
        { ruleId: 'fail', status: 'FAIL', severity: 'WARNING' },
        { ruleId: 'critical', status: 'FAIL', severity: 'CRITICAL' },
        { ruleId: 'extra', status: 'FAIL', severity: 'WARNING' },
      ],
      hasSession: true,
      phase: 'COMPLETED',
      prefs: { hidden: ['probe_dns'], pinned: ['http_timing'] },
    });
    expect(blocks.map(block => block.type)).toEqual(['http_timing', 'baseline_action', 'health_summary', 'rule_focus', 'rule_focus', 'rule_focus']);
    expect(blocks.filter(block => block.type === 'rule_focus').map(block => block.ruleId)).toEqual(['critical', 'fail', 'extra']);
    expect(blocks.some(block => block.type === 'quick_intent')).toBe(false);
  });

  test('非法布局配置被忽略', () => {
    expect(parseWorkspacePrefs('{')).toEqual({ prefs: null, error: '布局文档已忽略' });
    expect(parseWorkspacePrefs('{"hidden":["not-a-block"],"pinned":[]}')).toEqual({
      prefs: null,
      error: '布局文档已忽略',
    });
  });
});
