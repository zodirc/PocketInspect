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
import { perfRing } from '../services/native/perfRing';
import { bindAppStateRecovery } from './AppStateRecovery';
import { ErrorBoundary } from './ErrorBoundary';
import { bindFrameHitchMonitor } from './frameHitch';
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
import { useProbeProgressStore } from '../store/useProbeProgressStore';
import { useWorkspaceStore } from '../store/useWorkspaceStore';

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
    const began = Date.now();
    let disposed = false;
    const gateway = createNativeGateway({
      onProbeProgress: event => useProbeProgressStore.getState().setCurrent(event),
    });
    const runtime = createAppRuntime(gateway);
    bindInspect(runtime);
    bindAgent(runtime);
    const startup = {
      name: 'startup.runtime',
      durationMs: Date.now() - began,
      ok: true,
      errorCode: null,
      at: new Date().toISOString(),
    };
    void useWorkspaceStore.getState().bind(runtime);
    perfRing.attachWriter(async json => {
      await gateway.storage.writeJsonDocument('memory', 'perf_ring.json', json);
    });
    let stopHitch: () => void = () => undefined;
    const stopRecovery = bindAppStateRecovery();
    const arm = () => {
      if (disposed) {
        return;
      }
      perfRing.record(startup);
      stopHitch = bindFrameHitchMonitor(durationMs => {
        perfRing.record({ name: 'js.hitch', durationMs, ok: true, errorCode: null, at: new Date().toISOString() });
      });
    };
    void gateway.storage
      .readJsonDocument('memory', 'perf_ring.json')
      .then(raw => {
        if (disposed) {
          return;
        }
        perfRing.hydrate(raw);
        arm();
      })
      .catch(() => {
        arm();
      });
    return () => {
      disposed = true;
      stopHitch();
      stopRecovery();
      void perfRing.flush();
      gateway.dispose?.();
    };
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
