/**
 * @file src/screens/InvestigationScreen.tsx
 * @brief 排障时间线：假设、消息列表、审批和结论动作。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { ConclusionCard, InlineApprovalCard, InvestigationPlanHeader } from '../components/agent/InvestigationWidgets';
import { InvestigationStreamFooter, MessageRow, ProbeProgressLine } from '../components/agent/InvestigationTimeline';
import type { RootStackParamList } from '../app/navigation';
import type { AgentMessage, AgentPhase } from '../types/agent';
import { useAgentSessionStore } from '../store/useAgentSessionStore';
import { useInspectStore } from '../store/useInspectStore';

const QUICK_INTENTS = ['指定域名/端口连通性深挖', '开启 VPN/代理后网络异常排查', '对比上次正常报告找退化原因', '存储与运行环境健康评估'];

const PHASE_LABEL: Record<AgentPhase, string> = {
  IDLE: '等待描述现象',
  PREPARING_CONTEXT: '正在整理本机快照',
  STREAMING_MODEL: '正在推理',
  AWAITING_APPROVAL: '等待确认探测目标',
  EXECUTING_TOOLS: '正在执行探测',
  COMPLETED: '已形成结论',
  FAILED: '排障未完成',
  CANCELLED: '已保留完成的探测，可以继续输入',
};

/**
 * @brief 排障画布。
 * @param props 路由参数。
 * @returns 画布。
 */
export function InvestigationScreen(props: {
  route: RouteProp<RootStackParamList, 'Investigate'>;
  navigation: NativeStackNavigationProp<RootStackParamList>;
}) {
  const report = useInspectStore(state => state.report);
  const session = useAgentSessionStore(state => state.session);
  const startFromRule = useAgentSessionStore(state => state.startFromRule);
  const startFromIntent = useAgentSessionStore(state => state.startFromIntent);
  const continueWith = useAgentSessionStore(state => state.continueWith);
  const saveInvestigationReport = useAgentSessionStore(state => state.saveInvestigationReport);
  const applyConclusionChoice = useAgentSessionStore(state => state.applyConclusionChoice);
  const resolveApproval = useAgentSessionStore(state => state.resolveApproval);
  const steer = useAgentSessionStore(state => state.steer);
  const resumeHint = useAgentSessionStore(state => state.resumeHint);
  const continueAfterInterrupt = useAgentSessionStore(state => state.continueAfterInterrupt);
  const [draft, setDraft] = useState('');
  const started = useRef<string | null>(null);
  const listRef = useRef<FlatList<AgentMessage> | null>(null);
  const stickRef = useRef(true);

  useEffect(() => {
    const ruleId = props.route.params?.ruleId;
    if (!ruleId || !report || started.current === ruleId) {
      return;
    }
    started.current = ruleId;
    const rule = report.ruleResults.find(item => item.ruleId === ruleId);
    void startFromRule(report.facts, rule?.title ?? ruleId, ruleId, rule?.title ?? '异常归因');
  }, [props.route.params?.ruleId, report, startFromRule]);

  const messages = session?.messages ?? [];
  const phase = session?.phase ?? 'IDLE';
  const renderItem = useCallback(({ item }: { item: AgentMessage }) => <MessageRow message={item} phase={phase} />, [phase]);
  const scrollToArtifact = useCallback(
    (artifactId: string) => {
      const chrono = messages.findIndex(message => message.artifactRefId === artifactId);
      if (chrono < 0) {
        return;
      }
      stickRef.current = false;
      listRef.current?.scrollToIndex({ index: messages.length - 1 - chrono, viewPosition: 0.3 });
    },
    [messages],
  );

  return (
    <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <InvestigationPlanHeader plan={session?.plan ?? []} />
      {resumeHint ? (
        <Pressable onPress={() => void continueAfterInterrupt()}>
          <Text style={styles.banner}>连接因后台挂起中断 — 点击继续完成分析</Text>
        </Pressable>
      ) : null}
      {session ? (
        <Text style={styles.banner}>
          {session.phase === 'FAILED'
            ? `${session.failure?.code ?? 'FAILED'} · ${session.failure?.message ?? PHASE_LABEL.FAILED}`
            : PHASE_LABEL[session.phase]}
        </Text>
      ) : null}
      <ProbeProgressLine />
      {session ? (
        <FlatList
          ref={listRef}
          inverted
          style={styles.list}
          data={[...messages].reverse()}
          initialNumToRender={20}
          keyExtractor={item => item.id}
          renderItem={renderItem}
          onContentSizeChange={() => {
            if (stickRef.current) {
              listRef.current?.scrollToOffset({ offset: 0, animated: false });
            }
          }}
          ListHeaderComponent={<InvestigationStreamFooter stick={stickRef} list={listRef} />}
          onScroll={(event: NativeSyntheticEvent<NativeScrollEvent>) => {
            stickRef.current = event.nativeEvent.contentOffset.y < 80;
          }}
          scrollEventThrottle={16}
          onScrollToIndexFailed={info => {
            listRef.current?.scrollToOffset({ offset: Math.max(0, info.averageItemLength * info.index), animated: true });
          }}
        />
      ) : (
        <View style={styles.card}>
          {QUICK_INTENTS.map(intent => (
            <Pressable key={intent} onPress={() => void startFromIntent(intent)} style={styles.chip}>
              <Text>{intent}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <InlineApprovalCard
        pending={session?.pendingApprovals ?? []}
        onAllowOnce={() => resolveApproval((session?.pendingApprovals ?? []).map(item => ({ toolCallId: item.toolCallId, allow: true, rememberScope: false })))}
        onAllowSession={() => resolveApproval((session?.pendingApprovals ?? []).map(item => ({ toolCallId: item.toolCallId, allow: true, rememberScope: true })))}
        onDecline={() => resolveApproval((session?.pendingApprovals ?? []).map(item => ({ toolCallId: item.toolCallId, allow: false, rememberScope: false })))}
      />
      {session?.conclusion ? (
        <ConclusionCard
          conclusion={session.conclusion}
          artifacts={session.artifacts}
          onEvidence={scrollToArtifact}
          onSave={() => {
            void saveInvestigationReport().then(reportId => {
              if (reportId) {
                props.navigation.navigate('ReportDetail', { reportId });
              }
            });
          }}
          onChoice={(choiceId, label) => {
            void applyConclusionChoice(choiceId, label).then(reportId => {
              if (reportId) {
                props.navigation.navigate('ReportDetail', { reportId });
              }
            });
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
          const text = draft.trim();
          if (!text) {
            return;
          }
          const busy =
            session?.phase === 'PREPARING_CONTEXT' ||
            session?.phase === 'STREAMING_MODEL' ||
            session?.phase === 'AWAITING_APPROVAL' ||
            session?.phase === 'EXECUTING_TOOLS';
          if (session && busy) {
            steer(text);
          } else if (session) {
            void continueWith(text);
          } else {
            void startFromIntent(text);
          }
          setDraft('');
        }}
      >
        <Text style={styles.primaryText}>发送</Text>
      </Pressable>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, paddingBottom: 12 },
  list: { flex: 1 },
  card: { margin: 12, padding: 12, backgroundColor: '#f9fafb', borderRadius: 12 },
  chip: { paddingVertical: 10 },
  banner: { margin: 12, color: '#92400e' },
  input: { marginHorizontal: 12, borderWidth: 1, borderColor: '#d1d5db', borderRadius: 8, padding: 10 },
  primary: { margin: 12, backgroundColor: '#111827', borderRadius: 10, padding: 12 },
  primaryText: { color: '#fff', textAlign: 'center' },
});
