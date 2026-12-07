/**
 * @file src/screens/WorkbenchScreen.tsx
 * @brief 按本地规划渲染工作台。离线时不依赖模型。
 */

import { ScrollView, StyleSheet, Text } from 'react-native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { ProbeProgressLine } from '../components/agent/InvestigationTimeline';
import { WorkspaceBlockView } from '../components/workspace/registry';
import type { RootStackParamList } from '../app/navigation';
import { useWorkspaceStore } from '../store/useWorkspaceStore';

/**
 * @brief 工作台。
 * @param props 导航。
 * @returns 巡检总览。
 */
export function WorkbenchScreen(props: { navigation: NativeStackNavigationProp<RootStackParamList> }) {
  const blocks = useWorkspaceStore(state => state.blocks);
  const prefsError = useWorkspaceStore(state => state.prefsError);
  const hide = useWorkspaceStore(state => state.hide);
  const pin = useWorkspaceStore(state => state.pin);
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <ProbeProgressLine />
      {blocks.map(block => (
        <WorkspaceBlockView
          key={block.id}
          block={block}
          onHide={type => void hide(type)}
          onPin={type => void pin(type)}
          onOpenRule={(ruleId, title) => props.navigation.navigate('Investigate', { ruleId, title })}
          onOpenInvestigation={() => props.navigation.navigate('Investigate')}
        />
      ))}
      {prefsError ? <Text style={styles.error}>{prefsError}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 12 },
  error: { color: '#b91c1c' },
});
