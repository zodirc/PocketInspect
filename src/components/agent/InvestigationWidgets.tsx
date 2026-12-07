/**
 * @file src/components/agent/InvestigationWidgets.tsx
 * @brief 假设栏、思考折叠、探针组卡与内联审批。
 */

import { memo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { TimingBar } from '../metrics/TimingBar';
import type { ConclusionChoiceId, InvestigationHypothesis, PendingApproval, RootCauseConclusion, ToolUiArtifact } from '../../types/agent';

/**
 * @brief 吸顶假设进度。
 * @param props 假设列表。
 * @returns 可展开的进度栏。
 */
export const InvestigationPlanHeader = memo(function InvestigationPlanHeader(props: { plan: InvestigationHypothesis[] }) {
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
}, (prev, next) =>
  prev.plan.length === next.plan.length &&
  prev.plan.every(
    (item, index) =>
      item.id === next.plan[index]?.id && item.status === next.plan[index]?.status && item.hypothesis === next.plan[index]?.hypothesis,
  ),
);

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
          {item.toolName} · {item.targetLabel} · {item.reason}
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
export function ConclusionCard(props: {
  conclusion: RootCauseConclusion;
  onSave: () => void;
  artifacts?: Record<string, ToolUiArtifact>;
  onEvidence?: (artifactId: string) => void;
  onChoice?: (choiceId: ConclusionChoiceId, label: string) => void;
}) {
  const blocks = props.conclusion.blocks ?? [];
  const choices = blocks.filter(block => block.type === 'choice');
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
      {props.conclusion.verifiedEvidenceIds
        .filter(id => !blocks.some(block => (block.type === 'evidence_ref' || block.type === 'timing') && block.artifactId === id))
        .map(id => (
          <Pressable key={id} onPress={() => props.onEvidence?.(id)}>
            <Text style={styles.link}>查看证据 {id}</Text>
          </Pressable>
        ))}
      {blocks.map((block, index) => {
        if (block.type === 'text' || block.type === 'fallback') {
          return (
            <Text key={`${block.type}-${index}`} style={styles.body}>
              {block.text}
            </Text>
          );
        }
        if (block.type === 'evidence_ref') {
          return (
            <Pressable key={block.artifactId} onPress={() => props.onEvidence?.(block.artifactId)}>
              <Text style={styles.link}>查看证据 {block.artifactId}</Text>
            </Pressable>
          );
        }
        if (block.type === 'timing') {
          return <ArtifactBody key={block.artifactId} artifact={props.artifacts?.[block.artifactId]} />;
        }
        return null;
      })}
      {choices.map(block =>
        block.type === 'choice' ? (
          <Pressable key={block.choiceId} onPress={() => props.onChoice?.(block.choiceId, block.label)} style={styles.button}>
            <Text>{block.label}</Text>
          </Pressable>
        ) : null,
      )}
      <Pressable onPress={props.onSave} style={styles.button}>
        <Text>生成正式诊断报告</Text>
      </Pressable>
    </View>
  );
}

/**
 * @brief 按工具名渲染证据。HTTP 耗时只读探针结果，不读模型给出的数字。
 * @param props 单条证据。
 * @returns 证据正文。
 */
export function ArtifactBody(props: { artifact?: ToolUiArtifact }) {
  const payload = props.artifact?.payload;
  if (!props.artifact || !Array.isArray(payload)) {
    return null;
  }
  const rows = payload as Array<Record<string, unknown>>;
  if (props.artifact.toolName === 'update_investigation_plan') {
    return <Text style={styles.body}>计划已更新</Text>;
  }
  if (props.artifact.toolName === 'resolve_dns') {
    return (
      <View>
        {rows.map(item => (
          <Text key={String(item.host)} style={styles.body}>
            {String(item.host)} {item.success ? readableList(item.addresses) : String(item.errorCode ?? '失败')}
          </Text>
        ))}
      </View>
    );
  }
  if (props.artifact.toolName === 'probe_tcp_connectivity') {
    return (
      <View>
        {rows.map(item => (
          <Text key={`${String(item.host)}:${String(item.port)}`} style={styles.body}>
            {String(item.host)}:{String(item.port)} RTT {String(item.rttAvgMs)} ms
          </Text>
        ))}
      </View>
    );
  }
  if (props.artifact.toolName === 'probe_http_timing') {
    return (
      <View>
        {rows.map(item => (
          <TimingBar
            key={String(item.url)}
            dns={numberOf(item.dnsDurationMs)}
            tcp={numberOf(item.tcpDurationMs)}
            tls={numberOf(item.tlsDurationMs)}
            ttfb={numberOf(item.ttfbDurationMs)}
          />
        ))}
      </View>
    );
  }
  return null;
}

/**
 * @brief 把地址数组收成一行。
 * @param value 可能是字符串数组。
 * @returns 展示文本。
 */
function readableList(value: unknown): string {
  return Array.isArray(value) ? value.map(item => String(item)).join(', ') : '';
}

/**
 * @brief 只接受证据里的数字。
 * @param value 字段值。
 * @returns 毫秒数。
 */
function numberOf(value: unknown): number {
  return typeof value === 'number' ? value : 0;
}

const styles = StyleSheet.create({
  header: { padding: 12, backgroundColor: '#111827' },
  title: { color: '#f9fafb', fontWeight: '600' },
  line: { color: '#d1d5db', marginTop: 4 },
  card: { margin: 12, padding: 12, borderRadius: 12, backgroundColor: '#f3f4f6' },
  body: { marginTop: 8, color: '#111827' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  button: { padding: 8, backgroundColor: '#e5e7eb', borderRadius: 8 },
  link: { color: '#1d4ed8', marginTop: 8 },
});
