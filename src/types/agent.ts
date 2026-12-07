/**
 * @file src/types/agent.ts
 * @brief 假设树、工具双视图、会话消息与排障结论契约。
 */

import type { ZodType } from 'zod';
import type { DiagnosticError } from './errors';
import type { InspectionFacts } from './snapshot';

/**
 * @brief 排障假设状态。
 */
export type HypothesisStatus = 'pending' | 'verifying' | 'confirmed' | 'ruled_out';

/**
 * @brief 一条结构化排障假设。
 */
export interface InvestigationHypothesis {
  id: string;
  hypothesis: string;
  status: HypothesisStatus;
  evidenceSummary?: string;
}

/**
 * @brief 工具安全门禁决策。
 */
export type ToolApprovalPolicy = 'ALLOW' | 'ASK_USER' | 'DENY';

/**
 * @brief 门禁评估结果。
 */
export interface PolicyDecision {
  policy: ToolApprovalPolicy;
  grantScopeKey?: string;
  reason?: string;
}

/**
 * @brief Agent 生命周期阶段。
 */
export type AgentPhase =
  | 'IDLE'
  | 'PREPARING_CONTEXT'
  | 'STREAMING_MODEL'
  | 'AWAITING_APPROVAL'
  | 'EXECUTING_TOOLS'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

/**
 * @brief 会话中的一条消息。工具原文与证据引用分离存放。
 */
export interface AgentMessage {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  content: string;
  thinking?: string;
  toolCalls?: Array<{ id: string; name: string; argumentsJson: string }>;
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  artifactRefId?: string;
  archiveLine?: string;
  createdAtIso: string;
}

/**
 * @brief 供界面渲染的完整探针证据。
 */
export interface ToolUiArtifact {
  id: string;
  toolName: string;
  toolCallId: string;
  title: string;
  payload: unknown;
  createdAtIso: string;
}

/**
 * @brief 工具执行的双视图结果。
 */
export interface ToolExecutionOutcome<TArtifact = unknown> {
  toolCallId: string;
  toolName: string;
  isError: boolean;
  durationMs: number;
  llmCompactView: string;
  uiArtifactPayload?: TArtifact;
  errorCode?: string;
}

/**
 * @brief 修复建议的责任边界。
 */
export type RemediationScope = 'DEVICE_USER' | 'NETWORK_ADMIN' | 'SERVER_SIDE';

/**
 * @brief 结论卡上允许的本地动作。这些动作不新增工具。
 */
export type ConclusionChoiceId = 'retest_baseline' | 'open_report' | 'continue';

/**
 * @brief 模型可选附带的展示块。毫秒数只能来自已有证据，不能由模型填写。
 */
export type ConclusionBlock =
  | { type: 'text'; text: string }
  | { type: 'evidence_ref'; artifactId: string }
  | { type: 'timing'; artifactId: string }
  | { type: 'choice'; choiceId: ConclusionChoiceId; label: string }
  | { type: 'fallback'; text: string };

/**
 * @brief 根因结论卡。
 */
export interface RootCauseConclusion {
  rootCauseTitle: string;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  summary: string;
  verifiedEvidenceIds: string[];
  remediations: Array<{ step: string; scope: RemediationScope }>;
  blocks?: ConclusionBlock[];
}

/**
 * @brief 工具执行时可用的中止信号。依赖由注册表闭包注入。
 */
export interface ToolRuntime {
  signal: AbortSignal;
}

/**
 * @brief 高内聚诊断工具定义。
 */
export interface DiagnosticToolDefinition<TInput, TArtifact = unknown> {
  name: string;
  description: string;
  inputSchema: ZodType<TInput>;
  concurrencySafe: boolean;
  evaluatePolicy: (input: TInput, sessionGrants: ReadonlySet<string>) => PolicyDecision;
  execute: (
    input: TInput,
    signal: AbortSignal,
  ) => Promise<{ llmCompactView: string; uiArtifactPayload?: TArtifact; archiveLine?: string }>;
}

/**
 * @brief 等待用户确认的敏感探测。
 */
export interface PendingApproval {
  toolCallId: string;
  toolName: string;
  grantScopeKey?: string;
  reason: string;
  targetLabel: string;
}

/**
 * @brief 用户对一条审批的决定。
 */
export interface ApprovalDecision {
  toolCallId: string;
  allow: boolean;
  rememberScope: boolean;
}

/**
 * @brief 单条排障会话。
 */
export interface DiagnosticSession {
  id: string;
  title: string;
  phase: AgentPhase;
  messages: AgentMessage[];
  artifacts: Record<string, ToolUiArtifact>;
  plan: InvestigationHypothesis[];
  grants: string[];
  pendingSteer: string[];
  pendingApprovals: PendingApproval[];
  baselineFacts?: InspectionFacts;
  baselineSummary?: string;
  focusRuleId?: string;
  usage: { inputTokens: number; outputTokens: number };
  iteration: number;
  conclusion?: RootCauseConclusion;
  reportId?: string;
  failure?: DiagnosticError;
  interrupted: boolean;
  anchoredSummary?: string;
  createdAtIso: string;
  updatedAtIso: string;
}

/**
 * @brief 单次排障的硬预算。
 */
export interface UsageBudget {
  maxIterations: number;
  maxSessionTokens: number;
}
