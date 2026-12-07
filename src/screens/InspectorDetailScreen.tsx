/**
 * @file src/screens/InspectorDetailScreen.tsx
 * @brief 按字段行展示专项快照。原始 JSON 只在复制动作里出现。
 */

import { Pressable, ScrollView, Share, StyleSheet, Text } from 'react-native';
import type { RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '../app/navigation';
import { useInspectStore } from '../store/useInspectStore';

/**
 * @brief 专项详情。
 * @param props 路由。
 * @returns 字段行。
 */
export function InspectorDetailScreen(props: { route: RouteProp<RootStackParamList, 'InspectorDetail'> }) {
  const report = useInspectStore(state => state.report);
  const section = props.route.params.section;
  const body =
    section === 'rules'
      ? report?.ruleResults ?? []
      : report?.facts[section === 'device' ? 'device' : section === 'network' ? 'network' : 'environment'] ?? {};
  const rows = section === 'rules' ? ruleRows(body) : fieldRows(body);
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.title}>{section}</Text>
      {rows.map(row => (
        <Text key={row.key}>
          {row.key}：{row.text}
        </Text>
      ))}
      <Pressable
        onPress={() => {
          void Share.share({ message: JSON.stringify(body, null, 2) });
        }}
      >
        <Text style={styles.link}>复制原始 JSON</Text>
      </Pressable>
    </ScrollView>
  );
}

/**
 * @brief 把对象摊成字段行。数组收成一行，不再把整段快照塞进单个文本。
 * @param value 快照或规则列表。
 * @param prefix 上层字段名。
 * @returns 字段行。
 */
function fieldRows(value: unknown, prefix = ''): Array<{ key: string; text: string }> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return [{ key: prefix || 'value', text: Array.isArray(value) ? value.map(item => String(item)).join(', ') : String(value) }];
  }
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) => {
    const label = prefix ? `${prefix}.${key}` : key;
    if (child && typeof child === 'object' && !Array.isArray(child)) {
      return fieldRows(child, label);
    }
    return fieldRows(child, label).map(row => (row.key === label ? row : { key: label, text: row.text }));
  });
}

/**
 * @brief 规则列表只展示状态和标题。
 * @param value 规则结果。
 * @returns 字段行。
 */
function ruleRows(value: unknown): Array<{ key: string; text: string }> {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map((item, index) => {
    const rule = item as { ruleId?: string; status?: string; title?: string };
    return { key: rule.ruleId ?? String(index), text: `[${rule.status ?? ''}] ${rule.title ?? ''}` };
  });
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 8 },
  title: { fontWeight: '700', marginBottom: 8 },
  link: { color: '#1d4ed8', marginTop: 8 },
});
