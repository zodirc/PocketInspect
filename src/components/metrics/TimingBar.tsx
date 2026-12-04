/**
 * @file src/components/metrics/TimingBar.tsx
 * @brief HTTP 分段耗时条。
 */

import { StyleSheet, Text, View } from 'react-native';

/**
 * @brief 分段耗时。
 */
export interface TimingParts {
  dns: number;
  tcp: number;
  tls: number;
  ttfb: number;
}

/**
 * @brief 按比例画出 DNS、TCP、TLS 与 TTFB。
 * @param props 分段毫秒。
 * @returns 色条。
 */
export function TimingBar(props: TimingParts) {
  const total = Math.max(1, props.dns + props.tcp + props.tls + props.ttfb);
  const parts = [
    { key: 'DNS', value: props.dns, color: '#3b82f6' },
    { key: 'TCP', value: props.tcp, color: '#22c55e' },
    { key: 'TLS', value: props.tls, color: '#f59e0b' },
    { key: 'TTFB', value: props.ttfb, color: '#ef4444' },
  ];
  return (
    <View>
      <View style={styles.track}>
        {parts.map(part => (
          <View key={part.key} style={{ width: `${(part.value / total) * 100}%`, backgroundColor: part.color, height: 10 }} />
        ))}
      </View>
      <Text style={styles.caption}>{parts.map(part => `${part.key} ${Math.round(part.value)}ms`).join('  ')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', borderRadius: 6, overflow: 'hidden', backgroundColor: '#e5e7eb' },
  caption: { marginTop: 6, color: '#374151', fontSize: 12 },
});
