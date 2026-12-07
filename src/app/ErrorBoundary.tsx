/**
 * @file src/app/ErrorBoundary.tsx
 * @brief 兜住界面异常，避免排障页白屏。
 */

import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { perfRing } from '../services/native/perfRing';

/**
 * @brief 错误边界状态。
 */
interface BoundaryState {
  message: string | null;
}

/**
 * @brief 全局错误边界。
 */
export class ErrorBoundary extends React.Component<React.PropsWithChildren, BoundaryState> {
  state: BoundaryState = { message: null };

  /**
   * @brief 从异常得到可展示的说明。
   * @param error 异常。
   * @returns 下一状态。
   */
  static getDerivedStateFromError(error: Error): BoundaryState {
    return { message: error.message };
  }

  /**
   * @brief 把渲染异常记进本机性能环，不上传。
   */
  componentDidCatch(): void {
    perfRing.record({
      name: 'js.render_error',
      durationMs: 0,
      ok: false,
      errorCode: 'ERR_RENDER',
      at: new Date().toISOString(),
    });
  }

  /**
   * @brief 渲染子树或错误页。
   * @returns 界面。
   */
  render() {
    if (!this.state.message) {
      return this.props.children;
    }
    return (
      <View style={styles.page}>
        <Text style={styles.title}>界面出现异常</Text>
        <Text>{this.state.message}</Text>
        <Pressable onPress={() => this.setState({ message: null })}>
          <Text style={styles.link}>返回继续</Text>
        </Pressable>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: 24, justifyContent: 'center', gap: 12 },
  title: { fontSize: 20, fontWeight: '700' },
  link: { color: '#1d4ed8' },
});
