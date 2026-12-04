/**
 * @file specs/NativeLlmTransport.ts
 * @brief 硬件凭据库与同源流式 SSE 传输契约。JS 层不接触明文密钥。
 */
import type { TurboModule, CodegenTypes } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

/**
 * @brief 一次流式推理请求。鉴权头由原生层按 profileId 注入。
 */
export interface LlmStreamRequest {
  readonly requestId: string;
  readonly profileId: string;
  readonly endpointUrl: string;
  readonly authHeaderName: string;
  readonly authSchemePrefix: string;
  readonly extraHeadersJson: string;
  readonly bodyJson: string;
  readonly connectTimeoutMs: number;
  readonly idleReadTimeoutMs: number;
}

/**
 * @brief 节流后的流式事件。
 */
export type LlmStreamEvent = Readonly<{
  requestId: string;
  eventType: string;
  statusCode: number;
  chunk: string | null;
  retryAfterSeconds: number;
  errorCode: string | null;
  errorMessage: string | null;
}>;

/**
 * @brief NativeLlmTransport 模块规格。
 */
export interface Spec extends TurboModule {
  saveCredential(
    profileId: string,
    allowedOrigin: string,
    allowPlainHttpLan: boolean,
    apiKey: string,
  ): Promise<string>;
  hasCredential(profileId: string): Promise<boolean>;
  deleteCredential(profileId: string): Promise<boolean>;
  startStream(request: LlmStreamRequest): Promise<void>;
  cancelStream(requestId: string): Promise<void>;
  readonly onStreamEvent: CodegenTypes.EventEmitter<LlmStreamEvent>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('NativeLlmTransport');
