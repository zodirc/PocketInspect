/**
 * @file src/screens/ModelSettingsScreen.tsx
 * @brief 模型配置、连通性测试、记忆与脱敏说明。
 */

import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput } from 'react-native';
import type { LlmWireProtocol } from '../types/llm';
import { useInspectStore } from '../store/useInspectStore';

/**
 * @brief 设置页。明文密钥只在保存瞬间交给原生传输层。
 * @returns 设置页。
 */
export function ModelSettingsScreen() {
  const runtime = useInspectStore(state => state.runtime);
  const [name, setName] = useState('主力模型');
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [modelId, setModelId] = useState('gpt-4.1');
  const [protocol, setProtocol] = useState<LlmWireProtocol>('openai-compatible');
  const [apiKey, setApiKey] = useState('');
  const [allowPlain, setAllowPlain] = useState(false);
  const [message, setMessage] = useState('仅在您主动发起 AI 排障时，经本地脱敏后的诊断指标才会直接发送至您所配置的模型 API 端点。');

  /**
   * @brief 保存非敏感配置，并把密钥交给硬件凭据库。
   */
  async function save() {
    if (!runtime) {
      return;
    }
    const origin = originOf(baseUrl);
    const mask = await runtime.gateway.llm.saveCredential('primary', origin, allowPlain, apiKey);
    await runtime.profiles.save({
      primaryProfile: {
        id: 'primary',
        name,
        protocol,
        baseUrl,
        modelId,
        contextWindowTokens: 128000,
        maxOutputTokens: 4096,
        keyMaskPreview: mask,
        allowPlainHttpLan: allowPlain,
      },
    });
    setApiKey('');
    setMessage(`已保存，密钥掩码 ${mask}`);
  }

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
      <Pressable style={styles.button} onPress={() => void save()}>
        <Text style={styles.buttonText}>保存凭据</Text>
      </Pressable>
      <Pressable
        style={styles.button}
        onPress={() => {
          void (async () => {
            const routing = await runtime?.profiles.load();
            if (!runtime || !routing) {
              return;
            }
            await runtime.llm.testConnection(routing.primaryProfile);
            setMessage('连通性测试已完成');
          })();
        }}
      >
        <Text style={styles.buttonText}>测试连通性</Text>
      </Pressable>
      <Pressable
        onPress={() => {
          void runtime?.memory.clear();
          void runtime?.gateway.storage.listDocumentKeys('sessions').then(async keys => {
            await Promise.all(keys.map(key => runtime.gateway.storage.deleteJsonDocument('sessions', key)));
          });
          setMessage('已清空本地会话与设备备忘');
        }}
      >
        <Text>清空本地会话与设备记忆</Text>
      </Pressable>
    </ScrollView>
  );
}

/**
 * @brief 从基址提取 scheme、主机与端口。
 * @param baseUrl 基址。
 * @returns 源站。
 */
function originOf(baseUrl: string): string {
  const match = /^(https?):\/\/([^/:]+)(?::(\d+))?/i.exec(baseUrl.trim());
  if (!match) {
    return baseUrl;
  }
  const port = match[3] ?? (match[1] === 'https' ? '443' : '80');
  return `${match[1]}://${match[2]}:${port}`;
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 10 },
  note: { color: '#374151' },
  input: { borderWidth: 1, borderColor: '#d1d5db', borderRadius: 8, padding: 10 },
  button: { backgroundColor: '#111827', borderRadius: 8, padding: 12 },
  buttonText: { color: '#fff', textAlign: 'center' },
  active: { fontWeight: '700' },
});
