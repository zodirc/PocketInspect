/**
 * @file src/components/workspace/WorkspaceBlocks.tsx
 * @brief 工作台静态块注册表。每个块只调用已有的 store 动作。
 */

import { memo, type ComponentType } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { TimingBar } from '../metrics/TimingBar';
import type { WorkspaceBlock, WorkspaceBlockType } from '../../domain/capabilities/workspace/planWorkspace';
import { useAgentSessionStore } from '../../store/useAgentSessionStore';
import { useInspectStore } from '../../store/useInspectStore';

const QUICK_INTENTS = ['指定域名/端口连通性深挖', '开启 VPN/代理后网络异常排查', '对比上次正常报告找退化原因', '存储与运行环境健康评估'];

/**
 * @brief 块组件收到的导航与隐藏回调。
 */
export interface WorkspaceBlockProps {
  block: WorkspaceBlock;
  onOpenRule: (ruleId: string, title: string) => void;
  onOpenInvestigation: () => void;
  onHide: (type: WorkspaceBlockType) => void;
  onPin: (type: WorkspaceBlockType) => void;
}

/**
 * @brief 一键巡检。
 */
const BaselineBlock = memo(function BaselineBlock(props: WorkspaceBlockProps) {
  const running = useInspectStore(state => state.running);
  const error = useInspectStore(state => state.error);
  const runBaseline = useInspectStore(state => state.runBaseline);
  return (
    <View style={styles.card}>
      <Pressable style={styles.primary} onPress={() => void runBaseline()} disabled={running}>
        <Text style={styles.primaryText}>{running ? '正在巡检…' : '全面巡检'}</Text>
      </Pressable>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <BlockActions {...props} />
    </View>
  );
});

/**
 * @brief 健康摘要。
 */
const HealthBlock = memo(function HealthBlock(props: WorkspaceBlockProps) {
  const summary = useInspectStore(state => state.report?.summary ?? null);
  if (!summary) {
    return null;
  }
  return (
    <View style={styles.card}>
      <Text style={styles.title}>
        {summary.overallStatus} · {summary.score}
      </Text>
      <Text>
        通过 {summary.counts.PASS} / 警告 {summary.counts.WARN} / 失败 {summary.counts.FAIL} / 跳过 {summary.counts.SKIP}
      </Text>
      <BlockActions {...props} />
    </View>
  );
});

/**
 * @brief HTTP 分段耗时。数字来自巡检报告。
 */
const HttpBlock = memo(function HttpBlock(props: WorkspaceBlockProps) {
  const http = useInspectStore(state => state.report?.probes.http ?? []);
  return (
    <View style={styles.card}>
      {http.map(item => (
        <View key={item.url}>
          <Text style={styles.title}>{item.url}</Text>
          <TimingBar dns={item.dnsDurationMs} tcp={item.tcpDurationMs} tls={item.tlsDurationMs} ttfb={item.ttfbDurationMs} />
        </View>
      ))}
      <BlockActions {...props} />
    </View>
  );
});

/**
 * @brief 一条失败或警告规则。
 */
const RuleBlock = memo(function RuleBlock(props: WorkspaceBlockProps) {
  const rule = useInspectStore(state => state.report?.ruleResults.find(item => item.ruleId === props.block.ruleId));
  if (!rule) {
    return null;
  }
  return (
    <View style={styles.card}>
      <Text style={styles.title}>
        [{rule.status}] {rule.title}
      </Text>
      <Text>{rule.remediation ?? rule.expectedText}</Text>
      <Pressable onPress={() => props.onOpenRule(rule.ruleId, rule.title)}>
        <Text style={styles.link}>AI 深度归因</Text>
      </Pressable>
      <BlockActions {...props} />
    </View>
  );
});

/**
 * @brief DNS 结果列表。
 */
const DnsBlock = memo(function DnsBlock(props: WorkspaceBlockProps) {
  const dns = useInspectStore(state => state.report?.probes.dns ?? []);
  return (
    <View style={styles.card}>
      {dns.map(item => (
        <Text key={item.host}>
          {item.host} {item.success ? item.addresses.join(', ') : item.errorCode}
        </Text>
      ))}
      <BlockActions {...props} />
    </View>
  );
});

/**
 * @brief TCP 结果列表。
 */
const TcpBlock = memo(function TcpBlock(props: WorkspaceBlockProps) {
  const tcp = useInspectStore(state => state.report?.probes.tcp ?? []);
  return (
    <View style={styles.card}>
      {tcp.map(item => (
        <Text key={`${item.host}:${item.port}`}>
          {item.host}:{item.port} RTT {item.rttAvgMs} ms
        </Text>
      ))}
      <BlockActions {...props} />
    </View>
  );
});

/**
 * @brief 回到未完成的排障会话。
 */
const ResumeBlock = memo(function ResumeBlock(props: WorkspaceBlockProps) {
  const title = useAgentSessionStore(state => state.session?.title ?? '未完成的排障');
  return (
    <View style={styles.card}>
      <Text style={styles.title}>{title}</Text>
      <Pressable onPress={props.onOpenInvestigation}>
        <Text style={styles.link}>继续排障</Text>
      </Pressable>
      <BlockActions {...props} />
    </View>
  );
});

/**
 * @brief 没有报告时的四个快捷意图。
 */
const QuickIntentBlock = memo(function QuickIntentBlock(props: WorkspaceBlockProps) {
  const startFromIntent = useAgentSessionStore(state => state.startFromIntent);
  return (
    <View style={styles.card}>
      {QUICK_INTENTS.map(intent => (
        <Pressable
          key={intent}
          onPress={() => {
            props.onOpenInvestigation();
            void startFromIntent(intent);
          }}
        >
          <Text style={styles.link}>{intent}</Text>
        </Pressable>
      ))}
      <BlockActions {...props} />
    </View>
  );
});

/**
 * @brief 未知块的占位。旧配置不会因此崩溃。
 */
const UnknownBlock = memo(function UnknownBlock(props: WorkspaceBlockProps) {
  return (
    <View style={styles.card}>
      <Text style={styles.title}>当前版本无法显示</Text>
      <BlockActions {...props} />
    </View>
  );
});

/**
 * @brief 隐藏和置顶。布局文档只允许这两种调整。
 * @param props 块回调。
 * @returns 两个文字按钮。
 */
function BlockActions(props: WorkspaceBlockProps) {
  return (
    <View style={styles.actions}>
      <Pressable onPress={() => props.onPin(props.block.type)}>
        <Text style={styles.hide}>置顶</Text>
      </Pressable>
      <Pressable onPress={() => props.onHide(props.block.type)}>
        <Text style={styles.hide}>隐藏</Text>
      </Pressable>
    </View>
  );
}

/**
 * @brief 交给注册表的闭集组件。未知类型单独导出，避免写进可执行文档。
 */
export const workspaceBlockComponents: Record<WorkspaceBlockType, ComponentType<WorkspaceBlockProps>> & {
  unknown: ComponentType<WorkspaceBlockProps>;
} = {
  baseline_action: BaselineBlock,
  health_summary: HealthBlock,
  http_timing: HttpBlock,
  rule_focus: RuleBlock,
  probe_dns: DnsBlock,
  probe_tcp: TcpBlock,
  resume_session: ResumeBlock,
  quick_intent: QuickIntentBlock,
  unknown: UnknownBlock,
};

const styles = StyleSheet.create({
  card: { padding: 12, borderRadius: 12, backgroundColor: '#f9fafb', gap: 8 },
  primary: { backgroundColor: '#111827', borderRadius: 12, padding: 16 },
  primaryText: { color: '#fff', textAlign: 'center', fontWeight: '700' },
  title: { fontWeight: '700', color: '#111827' },
  link: { color: '#1d4ed8', marginTop: 8 },
  actions: { flexDirection: 'row', gap: 16 },
  hide: { color: '#6b7280', marginTop: 8 },
  error: { color: '#b91c1c' },
});
