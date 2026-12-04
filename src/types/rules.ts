/**
 * @file src/types/rules.ts
 * @brief 声明式规则契约，供离线巡检与 run_baseline_rules 共用。
 */

/**
 * @brief 规则所属诊断维度。
 */
export type RuleCategory = 'device' | 'network' | 'environment' | 'security';

/**
 * @brief 规则严重级别。
 */
export type RuleSeverity = 'INFO' | 'WARNING' | 'CRITICAL';

/**
 * @brief 单条规则的判定状态。
 */
export type CheckStatus = 'PASS' | 'WARN' | 'FAIL' | 'SKIP';

/**
 * @brief 叶子条件支持的比较算子。
 */
export type RuleOperator =
  | 'eq'
  | 'neq'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'in'
  | 'notIn'
  | 'contains'
  | 'matchesRegex'
  | 'exists';

/**
 * @brief 针对单个事实路径的叶子条件。
 */
export interface LeafCondition {
  factPath: string;
  operator: RuleOperator;
  value?: unknown;
}

/**
 * @brief 全与 / 任一组合条件。
 */
export interface ConditionGroup {
  all?: Array<LeafCondition | ConditionGroup>;
  any?: Array<LeafCondition | ConditionGroup>;
}

/**
 * @brief 一条声明式诊断规则。
 */
export interface RuleDefinition {
  id: string;
  version: number;
  category: RuleCategory;
  title: string;
  description: string;
  platforms?: Array<'android' | 'ios'>;
  requiresOnline?: boolean;
  severity: RuleSeverity;
  passCondition: ConditionGroup;
  expectedText: string;
  remediation: string;
}

/**
 * @brief 规则评估结果。
 */
export interface RuleCheckResult {
  ruleId: string;
  category: RuleCategory;
  title: string;
  severity: RuleSeverity;
  status: CheckStatus;
  actualValue: unknown;
  expectedText: string;
  reason: string;
  remediation: string | null;
}
