/**
 * @file src/screens/RecordsCenterScreen.tsx
 * @brief 历史报告与排障会话列表。
 */

import React, { useEffect } from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../app/navigation';
import { useAgentSessionStore } from '../store/useAgentSessionStore';
import { useInspectStore } from '../store/useInspectStore';

/**
 * @brief 历史中心。
 * @param props 导航。
 * @returns 双列表。
 */
export function RecordsCenterScreen(props: { navigation: NativeStackNavigationProp<RootStackParamList> }) {
  const runtime = useInspectStore(state => state.runtime);
  const sessions = useAgentSessionStore(state => state.sessions);
  const refreshSessions = useAgentSessionStore(state => state.refreshSessions);
  const [reports, setReports] = React.useState<Array<{ id: string; title: string; overallStatus: string }>>([]);
  useEffect(() => {
    void refreshSessions();
    void runtime?.reports.list().then(items => setReports(items.map(item => ({ id: item.id, title: item.title, overallStatus: item.overallStatus }))));
  }, [refreshSessions, runtime]);
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.title}>历史报告</Text>
      {reports.map(item => (
        <Pressable key={item.id} onPress={() => props.navigation.navigate('ReportDetail', { reportId: item.id })}>
          <Text>
            {item.overallStatus} · {item.title}
          </Text>
        </Pressable>
      ))}
      <Text style={styles.title}>排障会话</Text>
      {sessions.map(item => (
        <Text key={item.id}>
          {item.phase} · {item.title}
        </Text>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 8 },
  title: { fontWeight: '700', marginTop: 12 },
});
