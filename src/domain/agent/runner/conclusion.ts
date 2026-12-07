/**
 * @file src/domain/agent/runner/conclusion.ts
 * @brief 从模型最终文本中解析根因结论卡，并丢弃无法对应证据的展示块。
 */

import { z } from 'zod';
import type { ConclusionBlock, ConclusionChoiceId, RemediationScope, RootCauseConclusion, ToolUiArtifact } from '../../../types/agent';

const FALLBACK_TEXT = '部分展示块无法显示，已忽略。';
const blockSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }),
  z.object({ type: z.literal('evidence_ref'), artifactId: z.string() }),
  z.object({ type: z.literal('timing'), artifactId: z.string() }),
  z.object({ type: z.literal('choice'), choiceId: z.enum(['retest_baseline', 'open_report', 'continue']), label: z.string().optional() }),
]);

const SCOPES = new Set<RemediationScope>(['DEVICE_USER', 'NETWORK_ADMIN', 'SERVER_SIDE']);
const CHOICES = new Set<ConclusionChoiceId>(['retest_baseline', 'open_report', 'continue']);

/**
 * @brief 结论动作的本地落点。重新巡检不经过模型。
 */
export interface ConclusionChoiceActions {
  runBaseline: () => void;
  openReport: () => void;
  continueWith: (text: string) => void;
}

/**
 * @brief 解析结论。找不到结构时降级为低置信度摘要。
 * @param text 模型文本。
 * @param evidenceIds 本会话已有证据标识，用于过滤幻觉引用。
 * @param artifacts 证据正文。timing 块只接受 HTTP 计时证据。
 * @returns 根因结论。
 */
export function parseConclusion(
  text: string,
  evidenceIds: readonly string[],
  artifacts?: Record<string, Pick<ToolUiArtifact, 'toolName' | 'payload'>>,
): RootCauseConclusion {
  const payload = extractPayload(text);
  if (!payload) {
    return {
      rootCauseTitle: '未形成结构化结论',
      confidence: 'LOW',
      summary: text.trim() || '模型没有返回可解析的结论。',
      verifiedEvidenceIds: [],
      remediations: [],
    };
  }
  const confidence = payload.confidence === 'HIGH' || payload.confidence === 'MEDIUM' ? payload.confidence : 'LOW';
  const verified = Array.isArray(payload.verifiedEvidenceIds)
    ? payload.verifiedEvidenceIds.filter((id): id is string => typeof id === 'string' && evidenceIds.includes(id))
    : [];
  const remediations = Array.isArray(payload.remediations)
    ? payload.remediations.flatMap(item => {
        if (!item || typeof item !== 'object') {
          return [];
        }
        const step = 'step' in item && typeof item.step === 'string' ? item.step : '';
        const scope = 'scope' in item && typeof item.scope === 'string' ? item.scope : '';
        if (!step || !SCOPES.has(scope as RemediationScope)) {
          return [];
        }
        return [{ step, scope: scope as RemediationScope }];
      })
    : [];
  const conclusion: RootCauseConclusion = {
    rootCauseTitle: typeof payload.rootCauseTitle === 'string' ? payload.rootCauseTitle : '未命名根因',
    confidence,
    summary: typeof payload.summary === 'string' ? payload.summary : text,
    verifiedEvidenceIds: verified,
    remediations,
  };
  if ('blocks' in payload) {
    const blocks = parseBlocks(payload.blocks, evidenceIds, artifacts);
    if (blocks && blocks.length > 0) {
      conclusion.blocks = blocks;
    }
  }
  return conclusion;
}

/**
 * @brief 执行结论卡动作。retest_baseline 只走本地巡检。
 * @param choiceId 动作标识。
 * @param label 按钮文案，继续分析时作为用户补充。
 * @param actions 三个本地落点。
 */
export function runConclusionChoice(choiceId: ConclusionChoiceId, label: string, actions: ConclusionChoiceActions): void {
  if (choiceId === 'retest_baseline') {
    actions.runBaseline();
    return;
  }
  if (choiceId === 'open_report') {
    actions.openReport();
    return;
  }
  actions.continueWith(label);
}

/**
 * @brief 提取 json 代码块或整段 JSON。
 * @param text 模型文本。
 * @returns 对象或空。
 */
function extractPayload(text: string): Record<string, unknown> | null {
  const fenced = /```json\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced?.[1] ?? text.trim();
  try {
    const value = JSON.parse(candidate) as unknown;
    if (value && typeof value === 'object' && !Array.isArray(value) && 'rootCauseTitle' in value) {
      return value as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * @brief 丢掉未知类型、伪造证据和超长字段。非法块不影响标题。
 * @param value 模型给出的 blocks。
 * @param evidenceIds 已有证据标识。
 * @param artifacts 证据正文。
 * @returns 最多 8 个合法块。
 */
function parseBlocks(
  value: unknown,
  evidenceIds: readonly string[],
  artifacts?: Record<string, Pick<ToolUiArtifact, 'toolName' | 'payload'>>,
): ConclusionBlock[] | undefined {
  if (!Array.isArray(value) || value.length === 0) {
    return undefined;
  }
  const blocks: ConclusionBlock[] = [];
  let dropped = 0;
  for (const item of value) {
    const parsed = blockSchema.safeParse(item);
    if (!parsed.success) {
      dropped += 1;
      continue;
    }
    const record = parsed.data;
    if (record.type === 'text' && record.text.trim()) {
      blocks.push({ type: 'text', text: record.text.trim().slice(0, 200) });
    } else if (record.type === 'evidence_ref' && evidenceIds.includes(record.artifactId)) {
      blocks.push({ type: 'evidence_ref', artifactId: record.artifactId });
    } else if (record.type === 'timing' && evidenceIds.includes(record.artifactId)) {
      const artifact = artifacts?.[record.artifactId];
      if (artifact?.toolName === 'probe_http_timing' && Array.isArray(artifact.payload)) {
        blocks.push({ type: 'timing', artifactId: record.artifactId });
      } else {
        dropped += 1;
      }
    } else if (record.type === 'choice' && CHOICES.has(record.choiceId)) {
      const fallback = defaultChoiceLabel(record.choiceId);
      const label = record.label?.trim() ? record.label.trim().slice(0, 40) : fallback;
      blocks.push({ type: 'choice', choiceId: record.choiceId, label });
    } else {
      dropped += 1;
    }
    if (blocks.length >= 8) {
      break;
    }
  }
  if (blocks.length === 0) {
    return undefined;
  }
  if (dropped > 0 && blocks.length < 8) {
    blocks.push({ type: 'fallback', text: FALLBACK_TEXT });
  }
  return blocks;
}

/**
 * @brief 模型没写按钮文案时使用的短标签。
 * @param choiceId 动作标识。
 * @returns 不超过 40 字的标签。
 */
function defaultChoiceLabel(choiceId: ConclusionChoiceId): string {
  if (choiceId === 'retest_baseline') {
    return '重新巡检';
  }
  if (choiceId === 'open_report') {
    return '打开报告';
  }
  return '继续分析';
}
