/**
 * @file src/screens/InspectorDetailScreen.tsx
 * @brief 设备、网络、环境与规则的专项详情。
 */

import { ScrollView, StyleSheet, Text } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../app/navigation';
import { useInspectStore } from '../store/useInspectStore';

/**
 * @brief 专项详情。
 * @param props 路由。
 * @returns 详情页。
 */
export function InspectorDetailScreen(props: { route: RouteProp<RootStackParamList, 'InspectorDetail'> }) {
  const report = useInspectStore(state => state.report);
  const section = props.route.params.section;
  const body =
    section === 'rules'
      ? JSON.stringify(report?.ruleResults ?? [], null, 2)
      : JSON.stringify(report?.facts[section === 'device' ? 'device' : section === 'network' ? 'network' : 'environment'] ?? {}, null, 2);
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.title}>{section}</Text>
      <Text>{body}</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16 },
  title: { fontWeight: '700', marginBottom: 8 },
});
