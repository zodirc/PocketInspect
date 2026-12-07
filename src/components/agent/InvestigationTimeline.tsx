/**
 * @file src/components/agent/InvestigationTimeline.tsx
 * @brief 会话消息行、流式页脚和探测进度。页脚是唯一订阅流式切片的组件。
 */

import { memo, useEffect, type MutableRefObject, type RefObject } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import type { AgentMessage, AgentPhase } from '../../types/agent';
import { useActiveStreamSlice } from '../../store/useActiveStreamSlice';
import { useAgentSessionStore } from '../../store/useAgentSessionStore';
import { useProbeProgressStore } from '../../store/useProbeProgressStore';
import { ArtifactBody, ReasoningDisclosure } from './InvestigationWidgets';

/**
 * @brief 一条已经落定的消息。工具行只订阅自己的证据。
 */
export const MessageRow = memo(function MessageRow(props: { message: AgentMessage; phase: AgentPhase }) {
  const message = props.message;
  const artifact = useAgentSessionStore(state => (message.artifactRefId ? state.session?.artifacts[message.artifactRefId] : undefined));
  return (
    <View style={styles.row}>
      <Text style={styles.role}>{message.role === 'tool' ? message.toolName ?? 'tool' : message.role}</Text>
      {message.role === 'tool' ? <ArtifactBody artifact={artifact} /> : <Text style={styles.body}>{message.content}</Text>}
      {message.role === 'tool' && !artifact ? <Text style={styles.body}>{message.content}</Text> : null}
    </View>
  );
}, (prev, next) =>
  prev.phase === next.phase &&
  prev.message.id === next.message.id &&
  prev.message.content === next.message.content &&
  prev.message.artifactRefId === next.message.artifactRefId);

/**
 * @brief 列表页脚。文本增长时，仅在用户贴底的情况下滚到底。
 * @param props 贴底标记和列表引用。
 * @returns 正在增长的推理与正文。
 */
export function InvestigationStreamFooter(props: {
  stick: MutableRefObject<boolean>;
  list: RefObject<FlatList<AgentMessage> | null>;
}) {
  const thinking = useActiveStreamSlice(state => state.thinking);
  const text = useActiveStreamSlice(state => state.text);
  useEffect(() => {
    if (props.stick.current) {
      props.list.current?.scrollToOffset({ offset: 0, animated: false });
    }
  }, [thinking, text, props.stick, props.list]);
  if (!thinking && !text) {
    return null;
  }
  return (
    <View>
      <ReasoningDisclosure thinking={thinking} streaming={Boolean(thinking)} />
      {text ? <Text style={styles.stream}>{text}</Text> : null}
    </View>
  );
}

/**
 * @brief 当前探测批次的一行进度。没有进度时不占位。
 * @returns 进度文本。
 */
export function ProbeProgressLine() {
  const current = useProbeProgressStore(state => state.current);
  const tools = useProbeProgressStore(state => state.tools);
  if (!current && tools.length === 0) {
    return null;
  }
  const names = tools.length > 0 ? tools.join('、') : '';
  const step = current ? `${current.kind} ${current.index + 1}/${current.total} ${current.label}` : '';
  return <Text style={styles.progress}>{[names, step].filter(Boolean).join(' · ')}</Text>;
}

const styles = StyleSheet.create({
  row: { marginHorizontal: 12, marginVertical: 6, padding: 10, borderRadius: 10, backgroundColor: '#f9fafb' },
  role: { fontWeight: '700', marginBottom: 4, color: '#111827' },
  body: { color: '#111827' },
  stream: { margin: 12, color: '#111827' },
  progress: { marginHorizontal: 12, color: '#1d4ed8' },
});
