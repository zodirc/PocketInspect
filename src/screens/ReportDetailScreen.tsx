/**
 * @file src/screens/ReportDetailScreen.tsx
 * @brief 按摘要、规则、探针和排障结论分段展示报告。
 */

import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../app/navigation';
import { TimingBar } from '../components/metrics/TimingBar';
import { useInspectStore } from '../store/useInspectStore';
import type { DiagnosticReportV2 } from '../types/report';

/**
 * @brief 报告详情。
 * @param props 路由。
 * @returns 分段详情与导出按钮。
 */
export function ReportDetailScreen(props: { route: RouteProp<RootStackParamList, 'ReportDetail'> }) {
  const loadReport = useInspectStore(state => state.loadReport);
  const exportReport = useInspectStore(state => state.exportReport);
  const [report, setReport] = useState<DiagnosticReportV2 | null>(null);
  const [showPass, setShowPass] = useState(false);
  useEffect(() => {
    void loadReport(props.route.params.reportId).then(setReport);
  }, [loadReport, props.route.params.reportId]);
  const abnormal = report?.ruleResults.filter(item => item.status === 'FAIL' || item.status === 'WARN') ?? [];
  const passed = report?.ruleResults.filter(item => item.status === 'PASS' || item.status === 'SKIP') ?? [];
  const agent = report?.source === 'AGENT_INVESTIGATION' ? report.agentInvestigation : undefined;
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.title}>{report?.title ?? '报告'}</Text>
      <Text>{report ? `${report.summary.overallStatus} · ${report.summary.score}` : '读取中'}</Text>
      {abnormal.map(item => (
        <View key={item.ruleId} style={styles.card}>
          <Text style={styles.heading}>
            [{item.status}] {item.title}
          </Text>
          <Text>{item.reason}</Text>
        </View>
      ))}
      <Pressable onPress={() => setShowPass(value => !value)}>
        <Text style={styles.link}>{showPass ? '收起通过项' : `通过与跳过 ${passed.length} 项`}</Text>
      </Pressable>
      {showPass
        ? passed.map(item => (
            <Text key={item.ruleId}>
              [{item.status}] {item.title}
            </Text>
          ))
        : null}
      {report?.probes.dns.map(item => (
        <Text key={item.host}>
          DNS {item.host} {item.success ? item.addresses.join(', ') : item.errorCode}
        </Text>
      ))}
      {report?.probes.tcp.map(item => (
        <Text key={`${item.host}:${item.port}`}>
          TCP {item.host}:{item.port} RTT {item.rttAvgMs} ms
        </Text>
      ))}
      {report?.probes.http.map(item => (
        <View key={item.url} style={styles.card}>
          <Text>{item.url}</Text>
          <TimingBar dns={item.dnsDurationMs} tcp={item.tcpDurationMs} tls={item.tlsDurationMs} ttfb={item.ttfbDurationMs} />
        </View>
      ))}
      {agent ? (
        <View style={styles.card}>
          <Text style={styles.heading}>{agent.conclusion.rootCauseTitle}</Text>
          <Text>{agent.modelSummary}</Text>
          <Text>{agent.conclusion.summary}</Text>
          {agent.hypotheses.map(item => (
            <Text key={item.id}>
              {item.status} · {item.hypothesis}
            </Text>
          ))}
          {agent.conclusion.remediations.map(item => (
            <Text key={item.step}>
              {item.scope}：{item.step}
            </Text>
          ))}
          {agent.extraProbes.map((item, index) =>
            'url' in item ? (
              <View key={item.url}>
                <Text>{item.url}</Text>
                <TimingBar dns={item.dnsDurationMs} tcp={item.tcpDurationMs} tls={item.tlsDurationMs} ttfb={item.ttfbDurationMs} />
              </View>
            ) : 'rttAvgMs' in item ? (
              <Text key={`${item.host}:${item.port}`}>
                TCP {item.host}:{item.port} RTT {item.rttAvgMs} ms
              </Text>
            ) : (
              <Text key={`${item.host}-${index}`}>
                DNS {item.host} {item.success ? item.addresses.join(', ') : item.errorCode}
              </Text>
            ),
          )}
        </View>
      ) : null}
      <Pressable onPress={() => void exportReport(props.route.params.reportId, 'json')}>
        <Text style={styles.link}>导出 JSON</Text>
      </Pressable>
      <Pressable onPress={() => void exportReport(props.route.params.reportId, 'md')}>
        <Text style={styles.link}>导出 Markdown</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 10 },
  title: { fontSize: 20, fontWeight: '700' },
  heading: { fontWeight: '700' },
  card: { padding: 12, borderRadius: 12, backgroundColor: '#f9fafb', gap: 6 },
  link: { color: '#1d4ed8' },
});
