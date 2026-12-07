/**
 * @file src/domain/capabilities/workspace/planWorkspace.ts
 * @brief 用当前报告和会话决定工作台块顺序。不调用模型。
 */

import { z } from 'zod';

/**
 * @brief 工作台允许出现的块。未知类型由界面显示占位卡。
 */
export const WORKSPACE_BLOCK_TYPES = [
  'baseline_action',
  'health_summary',
  'http_timing',
  'rule_focus',
  'probe_dns',
  'probe_tcp',
  'resume_session',
  'quick_intent',
] as const;

/**
 * @brief 工作台块类型。
 */
export type WorkspaceBlockType = (typeof WORKSPACE_BLOCK_TYPES)[number];

/**
 * @brief 一块工作台内容。payload 仍在报告或会话里，这里只保留引用。
 */
export interface WorkspaceBlock {
  id: string;
  type: WorkspaceBlockType;
  payloadRef: 'report' | 'session' | 'none';
  ruleId?: string;
}

/**
 * @brief 用户对块类型的隐藏与置顶。
 */
export interface WorkspacePrefs {
  hidden: WorkspaceBlockType[];
  pinned: WorkspaceBlockType[];
}

const prefsSchema = z.object({
  hidden: z.array(z.enum(WORKSPACE_BLOCK_TYPES)),
  pinned: z.array(z.enum(WORKSPACE_BLOCK_TYPES)),
});

/**
 * @brief 规划工作台所需的只读输入。
 */
export interface WorkspacePlanInput {
  hasReport: boolean;
  hasHttp: boolean;
  hasDns: boolean;
  hasTcp: boolean;
  failingRules: Array<{ ruleId: string; status: string; severity?: string }>;
  hasSession: boolean;
  phase: string | null;
  prefs: WorkspacePrefs | null;
}

/**
 * @brief 读取布局配置。非法 JSON 被忽略，并给出可展示的说明。
 * @param raw 配置文档。
 * @returns 配置与错误说明。
 */
export function parseWorkspacePrefs(raw: string | null): { prefs: WorkspacePrefs | null; error: string | null } {
  if (!raw) {
    return { prefs: null, error: null };
  }
  try {
    const parsed = prefsSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      return { prefs: null, error: '布局文档已忽略' };
    }
    return { prefs: parsed.data, error: null };
  } catch {
    return { prefs: null, error: '布局文档已忽略' };
  }
}

/**
 * @brief 生成默认顺序，再应用隐藏和稳定置顶。
 * @param input 报告、会话与偏好。
 * @returns 要渲染的块。
 */
export function planWorkspace(input: WorkspacePlanInput): WorkspaceBlock[] {
  const blocks: WorkspaceBlock[] = [];
  const unfinished = input.hasSession && input.phase !== 'COMPLETED' && input.phase !== 'IDLE' && input.phase !== null;
  if (unfinished) {
    blocks.push({ id: 'resume_session', type: 'resume_session', payloadRef: 'session' });
  }
  blocks.push({ id: 'baseline_action', type: 'baseline_action', payloadRef: 'none' });
  if (input.hasReport) {
    blocks.push({ id: 'health_summary', type: 'health_summary', payloadRef: 'report' });
  }
  const ranked = [...input.failingRules].sort((left, right) => rankRule(right) - rankRule(left)).slice(0, 3);
  for (const rule of ranked) {
    blocks.push({ id: `rule_focus:${rule.ruleId}`, type: 'rule_focus', payloadRef: 'report', ruleId: rule.ruleId });
  }
  if (input.hasHttp) {
    blocks.push({ id: 'http_timing', type: 'http_timing', payloadRef: 'report' });
  }
  if (input.hasDns) {
    blocks.push({ id: 'probe_dns', type: 'probe_dns', payloadRef: 'report' });
  }
  if (input.hasTcp) {
    blocks.push({ id: 'probe_tcp', type: 'probe_tcp', payloadRef: 'report' });
  }
  if (!input.hasReport) {
    blocks.push({ id: 'quick_intent', type: 'quick_intent', payloadRef: 'none' });
  }
  const hidden = new Set(input.prefs?.hidden ?? []);
  const visible = blocks.filter(block => !hidden.has(block.type));
  const pinned = input.prefs?.pinned ?? [];
  const pinnedTypes = new Set(pinned);
  const front = pinned.flatMap(type => visible.filter(block => block.type === type));
  const rest = visible.filter(block => !pinnedTypes.has(block.type));
  return [...front, ...rest];
}

/**
 * @brief 严重失败排在警告前面。
 * @param rule 规则摘要。
 * @returns 排序权重。
 */
function rankRule(rule: { status: string; severity?: string }): number {
  if (rule.severity === 'CRITICAL' && rule.status === 'FAIL') {
    return 3;
  }
  if (rule.status === 'FAIL') {
    return 2;
  }
  if (rule.status === 'WARN') {
    return 1;
  }
  return 0;
}
