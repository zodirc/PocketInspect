/**
 * @file src/screens/ModelSettingsScreen.tsx
 * @brief 模型配置、连通性测试、工作台布局与本机性能记录。
 */

import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput } from 'react-native';
import type { LlmWireProtocol } from '../types/llm';
import { useInspectStore } from '../store/useInspectStore';
import { useWorkspaceStore } from '../store/useWorkspaceStore';

/**
 * @brief 设置页。明文密钥只在保存瞬间交给 store。
 * @returns 设置页。
 */
export function ModelSettingsScreen() {
  const saveProfile = useInspectStore(state => state.saveProfile);
  const testPrimaryConnection = useInspectStore(state => state.testPrimaryConnection);
  const clearLocalMemory = useInspectStore(state => state.clearLocalMemory);
  const perf = useInspectStore(state => state.perf);
  const refreshPerf = useInspectStore(state => state.refreshPerf);
  const exportPerf = useInspectStore(state => state.exportPerf);
  const resetPrefs = useWorkspaceStore(state => state.resetPrefs);
  const importPrefs = useWorkspaceStore(state => state.importPrefs);
  const exportPrefs = useWorkspaceStore(state => state.exportPrefs);
  const [name, setName] = useState('主力模型');
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [modelId, setModelId] = useState('gpt-4.1');
  const [protocol, setProtocol] = useState<LlmWireProtocol>('openai-compatible');
  const [apiKey, setApiKey] = useState('');
  const [allowPlain, setAllowPlain] = useState(false);
  const [useFast, setUseFast] = useState(false);
  const [fastName, setFastName] = useState('摘要模型');
  const [fastBaseUrl, setFastBaseUrl] = useState('https://api.openai.com/v1');
  const [fastModelId, setFastModelId] = useState('gpt-4.1-mini');
  const [fastProtocol, setFastProtocol] = useState<LlmWireProtocol>('openai-compatible');
  const [fastKey, setFastKey] = useState('');
  const [layoutDraft, setLayoutDraft] = useState('');
  const [message, setMessage] = useState('仅在您主动发起 AI 排障时，经本地脱敏后的诊断指标才会直接发送至您所配置的模型 API 端点。');

  useEffect(() => {
    refreshPerf();
  }, [refreshPerf]);

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.note}>{message}</Text>
      <TextInput value={name} onChangeText={setName} style={styles.input} placeholder="配置名称" />
      <TextInput value={baseUrl} onChangeText={setBaseUrl} style={styles.input} autoCapitalize="none" placeholder="Base URL" />
      <TextInput value={modelId} onChangeText={setModelId} style={styles.input} autoCapitalize="none" placeholder="模型标识" />
      <TextInput value={apiKey} onChangeText={setApiKey} style={styles.input} secureTextEntry placeholder="API Key" />
      <Text>协议 {protocol}</Text>
      {(['openai-compatible', 'anthropic-messages', 'google-gemini'] as LlmWireProtocol[]).map(item => (
        <Pressable key={item} onPress={() => setProtocol(item)}>
          <Text style={protocol === item ? styles.active : undefined}>{item}</Text>
        </Pressable>
      ))}
      <Text>允许局域网明文 HTTP</Text>
      <Switch value={allowPlain} onValueChange={setAllowPlain} />
      <Text>配置轻量摘要模型</Text>
      <Switch value={useFast} onValueChange={setUseFast} />
      {useFast ? (
        <>
          <TextInput value={fastName} onChangeText={setFastName} style={styles.input} placeholder="摘要模型名称" />
          <TextInput value={fastBaseUrl} onChangeText={setFastBaseUrl} style={styles.input} autoCapitalize="none" placeholder="摘要模型 Base URL" />
          <TextInput value={fastModelId} onChangeText={setFastModelId} style={styles.input} autoCapitalize="none" placeholder="摘要模型标识" />
          <TextInput value={fastKey} onChangeText={setFastKey} style={styles.input} secureTextEntry placeholder="摘要模型 API Key" />
          {(['openai-compatible', 'anthropic-messages', 'google-gemini'] as LlmWireProtocol[]).map(item => (
            <Pressable key={`fast-${item}`} onPress={() => setFastProtocol(item)}>
              <Text style={fastProtocol === item ? styles.active : undefined}>{item}</Text>
            </Pressable>
          ))}
        </>
      ) : null}
      <Pressable
        style={styles.button}
        onPress={() => {
          void saveProfile({
            name,
            baseUrl,
            modelId,
            protocol,
            apiKey,
            allowPlainHttpLan: allowPlain,
            fast: useFast
              ? { name: fastName, baseUrl: fastBaseUrl, modelId: fastModelId, protocol: fastProtocol, apiKey: fastKey, allowPlainHttpLan: allowPlain }
              : undefined,
          })
            .then(text => {
              setApiKey('');
              setFastKey('');
              setMessage(text);
            })
            .catch(error => setMessage(error instanceof Error ? error.message : '保存失败'));
        }}
      >
        <Text style={styles.buttonText}>保存凭据</Text>
      </Pressable>
      <Pressable
        style={styles.button}
        onPress={() => {
          void testPrimaryConnection().then(setMessage);
        }}
      >
        <Text style={styles.buttonText}>测试连通性</Text>
      </Pressable>
      <Pressable
        onPress={() => {
          void clearLocalMemory().then(() => setMessage('已清空本地会话与设备备忘'));
        }}
      >
        <Text>清空本地会话与设备记忆</Text>
      </Pressable>
      <Pressable
        onPress={() => {
          void resetPrefs().then(() => setMessage('已恢复默认工作台布局'));
        }}
      >
        <Text>恢复默认布局</Text>
      </Pressable>
      <Pressable
        onPress={() => {
          setLayoutDraft(exportPrefs());
          setMessage('已导出现有布局，可复制定稿后再导入');
        }}
      >
        <Text>导出布局</Text>
      </Pressable>
      <TextInput value={layoutDraft} onChangeText={setLayoutDraft} multiline placeholder="粘贴布局 JSON" style={styles.input} />
      <Pressable
        onPress={() => {
          void importPrefs(layoutDraft).then(() => setMessage('已尝试导入布局'));
        }}
      >
        <Text>导入布局</Text>
      </Pressable>
      <Text style={styles.note}>本机性能记录</Text>
      <Pressable onPress={refreshPerf}>
        <Text>刷新性能记录</Text>
      </Pressable>
      <Pressable
        onPress={() => {
          setMessage(exportPerf());
        }}
      >
        <Text>导出性能记录</Text>
      </Pressable>
      {perf.slice(-8).map(span => (
        <Text key={`${span.name}-${span.at}`}>
          {span.name} {Math.round(span.durationMs)} ms {span.ok ? '' : span.errorCode}
        </Text>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 10 },
  note: { color: '#374151' },
  input: { borderWidth: 1, borderColor: '#d1d5db', borderRadius: 8, padding: 10 },
  button: { backgroundColor: '#111827', borderRadius: 8, padding: 12 },
  buttonText: { color: '#fff', textAlign: 'center' },
  active: { fontWeight: '700' },
});
