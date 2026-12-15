/**
 * @file __tests__/agent/evidenceCard.test.tsx
 * @brief 有 HTTP 证据时渲染分段色条，非法结论块不影响标题。
 */

import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { ArtifactBody, ConclusionCard } from '../../src/components/agent/InvestigationWidgets';
import { parseConclusion } from '../../src/domain/agent/runner/conclusion';

(global as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(global as { IS_REACT_NATIVE_TEST_ENVIRONMENT?: boolean }).IS_REACT_NATIVE_TEST_ENVIRONMENT = true;

jest.mock('react-native', () => {
  const ReactLib = jest.requireActual('react');
  const host = (name: string) =>
    function MockHost(props: { children?: React.ReactNode }) {
      const { children, ...rest } = props;
      return ReactLib.createElement(name, rest, children);
    };
  return {
    StyleSheet: { create: (styles: unknown) => styles },
    View: host('View'),
    Text: host('Text'),
    Pressable: host('Pressable'),
  };
});

describe('证据卡与结论卡', () => {
  test('HTTP artifact 渲染 TimingBar 文案', async () => {
    const created: { current: renderer.ReactTestRenderer | null } = { current: null };
    await act(async () => {
      created.current = renderer.create(
        <ArtifactBody
          artifact={{
            id: 'art_http',
            toolName: 'probe_http_timing',
            toolCallId: 'call',
            title: 'probe_http_timing',
            createdAtIso: 't',
            payload: [{ url: 'https://example.com', dnsDurationMs: 1, tcpDurationMs: 2, tlsDurationMs: 3, ttfbDurationMs: 4 }],
          }}
        />,
      );
    });
    expect(JSON.stringify(created.current?.toJSON())).toContain('DNS 1ms');
  });

  test('非法块被丢掉后标题仍在，重新巡检不走继续分析', async () => {
    const conclusion = parseConclusion(
      JSON.stringify({
        rootCauseTitle: '链路分段偏慢',
        confidence: 'LOW',
        summary: '只引用已有证据',
        verifiedEvidenceIds: [],
        remediations: [],
        blocks: [{ type: 'diagram' }, { type: 'choice', choiceId: 'retest_baseline', label: '重新巡检' }],
      }),
      [],
    );
    const calls: string[] = [];
    const created: { current: renderer.ReactTestRenderer | null } = { current: null };
    await act(async () => {
      created.current = renderer.create(
        <ConclusionCard
          conclusion={conclusion}
          onSave={() => calls.push('save')}
          onChoice={choiceId => calls.push(choiceId)}
        />,
      );
    });
    const json = JSON.stringify(created.current?.toJSON());
    expect(json).toContain('链路分段偏慢');
    expect(json).not.toContain('diagram');
    let pressable = created.current?.root
      .findAll(node => String(node.type) === 'Text')
      .find(node => node.children.includes('重新巡检'))?.parent;
    while (pressable && typeof pressable.props.onPress !== 'function') {
      pressable = pressable.parent ?? undefined;
    }
    await act(async () => {
      pressable?.props.onPress();
    });
    expect(calls).toEqual(['retest_baseline']);
  });
});
