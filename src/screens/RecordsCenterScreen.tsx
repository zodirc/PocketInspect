/**
 * @file src/screens/RecordsCenterScreen.tsx
 * @brief 历史报告、可恢复会话，以及导入本应用导出的诊断文件。
 */

import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../app/navigation';
import { useAgentSessionStore } from '../store/useAgentSessionStore';
import { useInspectStore } from '../store/useInspectStore';

/**
 * @brief 历史中心。点会话才读取全文。
 * @param props 导航。
 * @returns 双列表和导入框。
 */
export function RecordsCenterScreen(props: { navigation: NativeStackNavigationProp<RootStackParamList> }) {
  const reports = useInspectStore(state => state.reports);
  const refreshReports = useInspectStore(state => state.refreshReports);
  const importReportText = useInspectStore(state => state.importReportText);
  const sessions = useAgentSessionStore(state => state.sessions);
  const refreshSessions = useAgentSessionStore(state => state.refreshSessions);
  const openSession = useAgentSessionStore(state => state.openSession);
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    void refreshSessions();
    void refreshReports();
  }, [refreshSessions, refreshReports]);
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.title}>导入诊断文件</Text>
      <TextInput
        value={draft}
        onChangeText={setDraft}
        multiline
        placeholder="粘贴本应用导出的 JSON 或 Markdown"
        style={styles.input}
      />
      <Pressable
        onPress={() => {
          void importReportText(draft).then(error => {
            setNotice(error ?? '已导入，可作为对比基线');
            if (!error) {
              setDraft('');
            }
          });
        }}
      >
        <Text style={styles.link}>导入</Text>
      </Pressable>
      {notice ? <Text>{notice}</Text> : null}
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
        <View key={item.id}>
          <Pressable
            onPress={() => {
              void openSession(item.id).then(opened => {
                if (opened) {
                  props.navigation.navigate('Investigate');
                }
              });
            }}
          >
            <Text>
              {item.phase} · {item.title}
            </Text>
          </Pressable>
          {item.reportId ? (
            <Pressable onPress={() => props.navigation.navigate('ReportDetail', { reportId: item.reportId as string })}>
              <Text style={styles.link}>打开报告</Text>
            </Pressable>
          ) : null}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 8 },
  title: { fontWeight: '700', marginTop: 12 },
  input: { minHeight: 80, borderWidth: 1, borderColor: '#d1d5db', borderRadius: 8, padding: 8 },
  link: { color: '#1d4ed8' },
});