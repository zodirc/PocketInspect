/**
 * @file src/domain/capabilities/rules/loadBuiltinRules.ts
 * @brief 加载并校验内置规则文档。
 */

import type { RuleDefinition } from '../../../types/rules';
import rawRules from './builtinRules.json';
import { ruleDocumentSchema } from './schema';

/**
 * @brief 解析内置规则。文档不合法时直接抛出，避免带病巡检。
 * @returns 规则列表。
 */
export function loadBuiltinRules(): RuleDefinition[] {
  return ruleDocumentSchema.parse(rawRules) as RuleDefinition[];
}
