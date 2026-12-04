/**
 * @file src/domain/agent/runner/conclusion.ts
 * @brief 从模型最终文本中解析根因结论卡。
 */

import type { RemediationScope, RootCauseConclusion } from '../../../types/agent';

const SCOPES = new Set<RemediationScope>(['DEVICE_USER', 'NETWORK_ADMIN', 'SERVER_SIDE']);

/**
 * @brief 解析结论。找不到结构时降级为低置信度摘要。
 * @param text 模型文本。
 * @param evidenceIds 本会话已有证据标识，用于过滤幻觉引用。
 * @returns 根因结论。
 */
export function parseConclusion(text: string, evidenceIds: readonly string[]): RootCauseConclusion {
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
  return {
    rootCauseTitle: typeof payload.rootCauseTitle === 'string' ? payload.rootCauseTitle : '未命名根因',
    confidence,
    summary: typeof payload.summary === 'string' ? payload.summary : text,
    verifiedEvidenceIds: verified,
    remediations,
  };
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
