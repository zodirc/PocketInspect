/**
 * @file src/screens/InvestigationScreen.tsx
 * @brief 结构化排障画布：假设、思考、审批、纠偏与结论。
 */

import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import {
  ConclusionCard,
  InlineApprovalCard,
  InvestigationPlanHeader,
  ProbeExecutionGroupCard,
  ReasoningDisclosure,
} from '../components/agent/InvestigationWidgets';
import type { RootStackParamList } from '../app/navigation';
import { useActiveStreamSlice } from '../store/useActiveStreamSlice';
import { useAgentSessionStore } from '../store/useAgentSessionStore';
import { useInspectStore } from '../store/useInspectStore';
import { agentInvestigationBlock, buildReport } from '../domain/capabilities/report/ReportBuilder';

const QUICK_INTENTS = ['指定域名/端口连通性深挖', '开启 VPN/代理后网络异常排查', '对比上次正常报告找退化原因', '存储与运行环境健康评估'];

/**
 * @brief 排障画布。
 * @param props 路由参数。
 * @returns 画布。
 */
export function InvestigationScreen(props: { route: RouteProp<RootStackParamList, 'Investigate'> }) {
  const report = useInspectStore(state => state.report);
  const runtime = useInspectStore(state => state.runtime);
  const session = useAgentSessionStore(state => state.session);
  const startFromRule = useAgentSessionStore(state => state.startFromRule);
  const startFromIntent = useAgentSessionStore(state => state.startFromIntent);
  const resolveApproval = useAgentSessionStore(state => state.resolveApproval);
  const steer = useAgentSessionStore(state => state.steer);
  const resumeHint = useAgentSessionStore(state => state.resumeHint);
  const continueAfterInterrupt = useAgentSessionStore(state => state.continueAfterInterrupt);
  const thinking = useActiveStreamSlice(state => state.thinking);
  const text = useActiveStreamSlice(state => state.text);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    const ruleId = props.route.params?.ruleId;
    if (ruleId && report) {
      const rule = report.ruleResults.find(item => item.ruleId === ruleId);
      void startFromRule(report.facts, rule?.title ?? ruleId, ruleId, rule?.title ?? '异常归因');
    }
  }, [props.route.params?.ruleId, report, startFromRule]);

  const streaming = session?.phase === 'STREAMING_MODEL';
  const toolNames = session?.messages.filter(message => message.role === 'tool').slice(-4).map(message => message.toolName ?? 'tool') ?? [];
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <InvestigationPlanHeader plan={session?.plan ?? []} />
      {resumeHint ? (
        <Pressable onPress={() => void continueAfterInterrupt()}>
          <Text style={styles.banner}>连接因后台挂起中断 — 点击继续完成分析</Text>
        </Pressable>
      ) : null}
      {!session ? (
        <View style={styles.card}>
          {QUICK_INTENTS.map(intent => (
            <Pressable key={intent} onPress={() => void startFromIntent(intent)} style={styles.chip}>
              <Text>{intent}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <ReasoningDisclosure thinking={thinking || session?.messages.find(message => message.thinking)?.thinking || ''} streaming={streaming} />
      <ProbeExecutionGroupCard names={toolNames} />
      <InlineApprovalCard
        pending={session?.pendingApprovals ?? []}
        onAllowOnce={() => resolveApproval((session?.pendingApprovals ?? []).map(item => ({ toolCallId: item.toolCallId, allow: true, rememberScope: false })))}
        onAllowSession={() => resolveApproval((session?.pendingApprovals ?? []).map(item => ({ toolCallId: item.toolCallId, allow: true, rememberScope: true })))}
        onDecline={() => resolveApproval((session?.pendingApprovals ?? []).map(item => ({ toolCallId: item.toolCallId, allow: false, rememberScope: false })))}
      />
      {text ? <Text style={styles.card}>{text}</Text> : null}
      {session?.conclusion ? (
        <ConclusionCard
          conclusion={session.conclusion}
          onSave={() => {
            const conclusion = session.conclusion;
            if (!runtime || !report || !conclusion) {
              return;
            }
            const built = buildReport({
              source: 'AGENT_INVESTIGATION',
              title: session.title,
              startedAtMs: Date.now() - 1000,
              facts: report.facts,
              probes: report.probes,
              ruleResults: report.ruleResults,
              collectionErrors: [],
              agentInvestigation: agentInvestigationBlock(session.id, 'configured-model', session.plan, [], conclusion),
            });
            void runtime.reports.save(built.report);
          }}
        />
      ) : null}
      <TextInput
        value={draft}
        onChangeText={setDraft}
        placeholder={session && session.phase !== 'COMPLETED' ? '补充线索 / 纠偏' : '描述要排查的现象'}
        style={styles.input}
      />
      <Pressable
        style={styles.primary}
        onPress={() => {
          if (session && (session.phase === 'STREAMING_MODEL' || session.phase === 'EXECUTING_TOOLS')) {
            steer(draft);
          } else {
            void startFromIntent(draft);
          }
          setDraft('');
        }}
      >
        <Text style={styles.primaryText}>发送</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: 32, gap: 8 },
  card: { margin: 12, padding: 12, backgroundColor: '#f9fafb', borderRadius: 12 },
  chip: { paddingVertical: 10 },
  banner: { margin: 12, color: '#92400e' },
  input: { marginHorizontal: 12, borderWidth: 1, borderColor: '#d1d5db', borderRadius: 8, padding: 10 },
  primary: { margin: 12, backgroundColor: '#111827', borderRadius: 10, padding: 12 },
  primaryText: { color: '#fff', textAlign: 'center' },
});
