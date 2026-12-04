/**
 * @file src/app/App.tsx
 * @brief 根导航：工作台、排障、历史与设置。
 */

import { useEffect } from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { createNativeGateway } from '../services/native/createNativeGateway';
import { bindAppStateRecovery } from './AppStateRecovery';
import { ErrorBoundary } from './ErrorBoundary';
import type { RootStackParamList, TabParamList } from './navigation';
import { createAppRuntime } from './runtime';
import { InspectorDetailScreen } from '../screens/InspectorDetailScreen';
import { InvestigationScreen } from '../screens/InvestigationScreen';
import { ModelSettingsScreen } from '../screens/ModelSettingsScreen';
import { RecordsCenterScreen } from '../screens/RecordsCenterScreen';
import { ReportDetailScreen } from '../screens/ReportDetailScreen';
import { WorkbenchScreen } from '../screens/WorkbenchScreen';
import { useAgentSessionStore } from '../store/useAgentSessionStore';
import { useInspectStore } from '../store/useInspectStore';

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<TabParamList>();

/**
 * @brief 四个主导航。
 * @returns 标签页。
 */
function Tabs() {
  return (
    <Tab.Navigator>
      <Tab.Screen name="Workbench" component={WorkbenchScreen} options={{ title: '工作台' }} />
      <Tab.Screen name="Investigate" component={InvestigationScreen} options={{ title: '智能排障' }} />
      <Tab.Screen name="Records" component={RecordsCenterScreen} options={{ title: '历史中心' }} />
      <Tab.Screen name="Settings" component={ModelSettingsScreen} options={{ title: '设置' }} />
    </Tab.Navigator>
  );
}

/**
 * @brief 应用根组件。启动时绑定原生网关。
 * @returns 导航树。
 */
export function App() {
  const bindInspect = useInspectStore(state => state.bind);
  const bindAgent = useAgentSessionStore(state => state.bind);
  useEffect(() => {
    const runtime = createAppRuntime(createNativeGateway());
    bindInspect(runtime);
    bindAgent(runtime);
    return bindAppStateRecovery();
  }, [bindInspect, bindAgent]);
  return (
    <ErrorBoundary>
      <SafeAreaProvider>
        <NavigationContainer>
          <Stack.Navigator>
            <Stack.Screen name="Tabs" component={Tabs} options={{ headerShown: false }} />
            <Stack.Screen name="InspectorDetail" component={InspectorDetailScreen} options={{ title: '专项详情' }} />
            <Stack.Screen name="ReportDetail" component={ReportDetailScreen} options={{ title: '报告详情' }} />
            <Stack.Screen name="Investigate" component={InvestigationScreen} options={{ title: '智能排障' }} />
          </Stack.Navigator>
        </NavigationContainer>
      </SafeAreaProvider>
    </ErrorBoundary>
  );
}
