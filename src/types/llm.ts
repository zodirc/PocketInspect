/**
 * @file src/types/llm.ts
 * @brief 跨服务商统一的模型配置、消息与流式增量契约。
 */

/**
 * @brief 客户端内置的三种线协议。
 */
export type LlmWireProtocol = 'openai-compatible' | 'anthropic-messages' | 'google-gemini';

/**
 * @brief 非敏感的模型提供商配置。真实密钥只存在于系统凭据库。
 */
export interface ModelProviderProfile {
  id: string;
  name: string;
  protocol: LlmWireProtocol;
  baseUrl: string;
  modelId: string;
  contextWindowTokens: number;
  maxOutputTokens: number;
  keyMaskPreview: string | null;
  allowPlainHttpLan: boolean;
  extraHeaders?: Record<string, string>;
}

/**
 * @brief 双槽位路由。fastProfile 缺省时回退到主力模型。
 */
export interface ModelRoutingConfig {
  primaryProfile: ModelProviderProfile;
  fastProfile?: ModelProviderProfile;
}

/**
 * @brief 统一工具调用。
 */
export interface UnifiedToolCall {
  id: string;
  name: string;
  argumentsJson: string;
}

/**
 * @brief 送入适配器的统一消息。
 */
export type UnifiedMessage =
  | { role: 'system'; content: string; cacheBreakpoint?: boolean }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; thinking?: string; toolCalls?: UnifiedToolCall[] }
  | { role: 'tool'; toolCallId: string; name?: string; content: string; isError?: boolean };

/**
 * @brief 发给模型的工具定义，schema 为 JSON Schema 对象。
 */
export interface LlmToolSchema {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/**
 * @brief 流式增量种类。
 */
export type StreamDeltaKind = 'thinking' | 'text' | 'tool_call';

/**
 * @brief 一次模型流中的增量片段。
 */
export interface StreamDelta {
  kind: StreamDeltaKind;
  text: string;
  toolCallIndex?: number;
  toolName?: string;
  toolCallId?: string;
}

/**
 * @brief 一轮助手输出的汇总。
 */
export interface AssistantTurnResult {
  text: string;
  thinking: string;
  toolCalls: UnifiedToolCall[];
  usage: { inputTokens: number; outputTokens: number };
  stopReason: 'end' | 'tool_use' | 'length' | 'error';
}

/**
 * @brief Token 用量。
 */
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}
