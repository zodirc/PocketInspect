/**
 * @file src/screens/WorkbenchScreen.tsx
 * @brief 一键基线巡检，以及异常项直达深度归因。
 */

import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { TimingBar } from '../components/metrics/TimingBar';
import { useInspectStore } from '../store/useInspectStore';
import type { RootStackParamList } from '../app/navigation';

/**
 * @brief 工作台。
 * @param props 导航。
 * @returns 巡检总览。
 */
export function WorkbenchScreen(props: { navigation: NativeStackNavigationProp<RootStackParamList> }) {
  const report = useInspectStore(state => state.report);
  const running = useInspectStore(state => state.running);
  const error = useInspectStore(state => state.error);
  const runBaseline = useInspectStore(state => state.runBaseline);
  const abnormal = report?.ruleResults.filter(item => item.status === 'FAIL' || item.status === 'WARN') ?? [];
  const http = report?.probes.http[0];
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Pressable style={styles.primary} onPress={() => void runBaseline()} disabled={running}>
        <Text style={styles.primaryText}>{running ? '正在巡检…' : '全面巡检'}</Text>
      </Pressable>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {report ? (
        <View style={styles.card}>
          <Text style={styles.title}>
            {report.summary.overallStatus} · {report.summary.score}
          </Text>
          <Text>
            通过 {report.summary.counts.PASS} / 警告 {report.summary.counts.WARN} / 失败 {report.summary.counts.FAIL} / 跳过{' '}
            {report.summary.counts.SKIP}
          </Text>
        </View>
      ) : null}
      {http ? <TimingBar dns={http.dnsDurationMs} tcp={http.tcpDurationMs} tls={http.tlsDurationMs} ttfb={http.ttfbDurationMs} /> : null}
      {abnormal.map(item => (
        <View key={item.ruleId} style={styles.card}>
          <Text style={styles.title}>
            [{item.status}] {item.title}
          </Text>
          <Text>{item.remediation ?? item.expectedText}</Text>
          <Pressable
            onPress={() =>
              props.navigation.navigate('Investigate', {
                ruleId: item.ruleId,
                title: item.title,
              })
            }
          >
            <Text style={styles.link}>AI 深度归因</Text>
          </Pressable>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 12 },
  primary: { backgroundColor: '#111827', borderRadius: 12, padding: 16 },
  primaryText: { color: '#fff', textAlign: 'center', fontWeight: '700' },
  card: { padding: 12, borderRadius: 12, backgroundColor: '#f9fafb' },
  title: { fontWeight: '700', marginBottom: 6 },
  link: { color: '#1d4ed8', marginTop: 8 },
  error: { color: '#b91c1c' },
});
