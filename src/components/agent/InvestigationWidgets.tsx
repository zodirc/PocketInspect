/**
 * @file src/components/agent/InvestigationWidgets.tsx
 * @brief 假设栏、思考折叠、探针组卡与内联审批。
 */

import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { InvestigationHypothesis, PendingApproval, RootCauseConclusion } from '../../types/agent';

/**
 * @brief 吸顶假设进度。
 * @param props 假设列表。
 * @returns 可展开的进度栏。
 */
export function InvestigationPlanHeader(props: { plan: InvestigationHypothesis[] }) {
  const [open, setOpen] = useState(false);
  const active = props.plan.find(item => item.status === 'verifying') ?? props.plan.find(item => item.status === 'pending');
  const index = active ? props.plan.indexOf(active) + 1 : props.plan.length;
  return (
    <Pressable onPress={() => setOpen(value => !value)} style={styles.header}>
      <Text style={styles.title}>
        {active ? `正在验证假设 ${index}/${props.plan.length}：${active.hypothesis}` : '等待排障假设'}
      </Text>
      {open
        ? props.plan.map(item => (
            <Text key={item.id} style={styles.line}>
              {item.status} · {item.hypothesis}
            </Text>
          ))
        : null}
    </Pressable>
  );
}

/**
 * @brief 推理过程折叠块。
 * @param props 思考文本与是否仍在流式输出。
 * @returns 折叠区。
 */
export function ReasoningDisclosure(props: { thinking: string; streaming: boolean }) {
  const [open, setOpen] = useState(false);
  if (!props.thinking) {
    return null;
  }
  return (
    <Pressable onPress={() => setOpen(value => !value)} style={styles.card}>
      <Text>{props.streaming ? '正在推理…' : '查看推理过程'}</Text>
      {open ? <Text style={styles.body}>{props.thinking}</Text> : null}
    </Pressable>
  );
}

/**
 * @brief 同一批次探针的紧凑任务卡。
 * @param props 工具名列表。
 * @returns 组卡。
 */
export function ProbeExecutionGroupCard(props: { names: string[] }) {
  if (props.names.length === 0) {
    return null;
  }
  return (
    <View style={styles.card}>
      <Text style={styles.title}>探测批次</Text>
      {props.names.map(name => (
        <Text key={name} style={styles.line}>
          {name}
        </Text>
      ))}
    </View>
  );
}

/**
 * @brief 内联安全授权卡。
 * @param props 待确认目标与三个动作。
 * @returns 授权卡。
 */
export function InlineApprovalCard(props: {
  pending: PendingApproval[];
  onAllowOnce: () => void;
  onAllowSession: () => void;
  onDecline: () => void;
}) {
  if (props.pending.length === 0) {
    return null;
  }
  return (
    <View style={styles.card}>
      {props.pending.map(item => (
        <Text key={item.toolCallId} style={styles.body}>
          {item.reason}
        </Text>
      ))}
      <View style={styles.row}>
        <Pressable onPress={props.onAllowOnce} style={styles.button}>
          <Text>允许本次</Text>
        </Pressable>
        <Pressable onPress={props.onAllowSession} style={styles.button}>
          <Text>本会话允许私有网段</Text>
        </Pressable>
        <Pressable onPress={props.onDecline} style={styles.button}>
          <Text>拒绝并跳过</Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * @brief 根因结论卡。
 * @param props 结论与固化动作。
 * @returns 结论卡。
 */
export function ConclusionCard(props: { conclusion: RootCauseConclusion; onSave: () => void }) {
  return (
    <View style={styles.card}>
      <Text style={styles.title}>
        {props.conclusion.rootCauseTitle} · {props.conclusion.confidence}
      </Text>
      <Text style={styles.body}>{props.conclusion.summary}</Text>
      {props.conclusion.remediations.map(item => (
        <Text key={item.step} style={styles.line}>
          {item.scope}：{item.step}
        </Text>
      ))}
      <Pressable onPress={props.onSave} style={styles.button}>
        <Text>生成正式诊断报告</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { padding: 12, backgroundColor: '#111827' },
  title: { color: '#f9fafb', fontWeight: '600' },
  line: { color: '#d1d5db', marginTop: 4 },
  card: { margin: 12, padding: 12, borderRadius: 12, backgroundColor: '#f3f4f6' },
  body: { marginTop: 8, color: '#111827' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  button: { padding: 8, backgroundColor: '#e5e7eb', borderRadius: 8 },
});
