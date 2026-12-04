/**
 * @file src/screens/ReportDetailScreen.tsx
 * @brief 报告详情与 JSON / Markdown 导出。
 */

import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../app/navigation';
import { useInspectStore } from '../store/useInspectStore';
import type { DiagnosticReportV2 } from '../types/report';

/**
 * @brief 报告详情。
 * @param props 路由。
 * @returns 详情与导出按钮。
 */
export function ReportDetailScreen(props: { route: RouteProp<RootStackParamList, 'ReportDetail'> }) {
  const runtime = useInspectStore(state => state.runtime);
  const [report, setReport] = useState<DiagnosticReportV2 | null>(null);
  useEffect(() => {
    void runtime?.reports.get(props.route.params.reportId).then(setReport);
  }, [runtime, props.route.params.reportId]);
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.title}>{report?.title ?? '报告'}</Text>
      <Text>{report ? `${report.summary.overallStatus} · ${report.summary.score}` : '读取中'}</Text>
      <Pressable onPress={() => void runtime?.reports.export(props.route.params.reportId, 'json')}>
        <Text style={styles.link}>导出 JSON</Text>
      </Pressable>
      <Pressable onPress={() => void runtime?.reports.export(props.route.params.reportId, 'md')}>
        <Text style={styles.link}>导出 Markdown</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 10 },
  title: { fontSize: 20, fontWeight: '700' },
  link: { color: '#1d4ed8' },
});
