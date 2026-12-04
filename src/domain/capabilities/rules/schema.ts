/**
 * @file src/domain/capabilities/rules/schema.ts
 * @brief 用 Zod 校验声明式规则文档。
 */

import { z } from 'zod';

/**
 * @brief 叶子条件模式。
 */
const leafSchema = z.object({
  factPath: z.string().min(1),
  operator: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'notIn', 'contains', 'matchesRegex', 'exists']),
  value: z.unknown().optional(),
});

/**
 * @brief 条件组模式。叶子与分组可嵌套。
 */
export const conditionGroupSchema: z.ZodType<{
  all?: unknown[];
  any?: unknown[];
}> = z.lazy(() =>
  z
    .object({
      all: z.array(z.union([leafSchema, conditionGroupSchema])).optional(),
      any: z.array(z.union([leafSchema, conditionGroupSchema])).optional(),
    })
    .refine(group => Boolean(group.all?.length || group.any?.length), {
      message: '条件组至少包含 all 或 any',
    }),
);

/**
 * @brief 单条规则模式。
 */
export const ruleDefinitionSchema = z.object({
  id: z.string().min(1),
  version: z.number().int().positive(),
  category: z.enum(['device', 'network', 'environment', 'security']),
  title: z.string().min(1),
  description: z.string(),
  platforms: z.array(z.enum(['android', 'ios'])).optional(),
  requiresOnline: z.boolean().optional(),
  severity: z.enum(['INFO', 'WARNING', 'CRITICAL']),
  passCondition: conditionGroupSchema,
  expectedText: z.string(),
  remediation: z.string(),
});

/**
 * @brief 规则文档模式。
 */
export const ruleDocumentSchema = z.array(ruleDefinitionSchema);
