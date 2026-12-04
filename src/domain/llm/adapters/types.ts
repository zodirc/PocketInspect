/**
 * @file src/domain/llm/adapters/types.ts
 * @brief 协议适配器的请求与增量累加器契约。
 */

import type { AssistantTurnResult, LlmToolSchema, ModelProviderProfile, StreamDelta, UnifiedMessage } from '../../../types/llm';
import type { SseEvent } from '../SseFrameParser';

/**
 * @brief 适配器产出的 HTTP 请求描述。密钥不在此结构中。
 */
export interface WireRequest {
  endpointUrl: string;
  authHeaderName: string;
  authSchemePrefix: string;
  extraHeaders: Record<string, string>;
  body: unknown;
}

/**
 * @brief 构建请求所需的统一输入。
 */
export interface AdapterInput {
  profile: ModelProviderProfile;
  messages: UnifiedMessage[];
  tools: LlmToolSchema[];
  maxOutputTokens: number;
}

/**
 * @brief 把 SSE 帧累加成一轮助手结果。
 */
export interface StreamAccumulator {
  push(event: SseEvent): StreamDelta[];
  finish(): AssistantTurnResult;
}

/**
 * @brief 一种线协议适配器。
 */
export interface ProtocolAdapter {
  build(input: AdapterInput): WireRequest;
  createAccumulator(): StreamAccumulator;
}

/**
 * @brief 拼接基址与路径。
 * @param baseUrl 基址。
 * @param path 相对路径。
 * @returns 绝对地址。
 */
export function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

/**
 * @brief 创建空的回合结果骨架。
 * @returns 初始结果。
 */
export function emptyTurn(): AssistantTurnResult {
  return {
    text: '',
    thinking: '',
    toolCalls: [],
    usage: { inputTokens: 0, outputTokens: 0 },
    stopReason: 'end',
  };
}
