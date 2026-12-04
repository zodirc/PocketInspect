/**
 * @file src/domain/capabilities/rules/RuleEvaluator.ts
 * @brief 声明式规则求值、SKIP 传播与健康分计算。
 */

import type { CheckStatus, ConditionGroup, LeafCondition, RuleCheckResult, RuleDefinition } from '../../../types/rules';
import { readFact } from '../collectors/factPath';

/**
 * @brief 规则评估汇总。
 */
export interface RuleEvaluation {
  results: RuleCheckResult[];
  counts: Record<CheckStatus, number>;
  score: number;
  overallStatus: 'HEALTHY' | 'WARNING' | 'CRITICAL';
}

/**
 * @brief 对事实执行全部规则。
 * @param rules 规则列表。
 * @param facts 事实根，可附带 probes。
 * @returns 逐条结果与健康分。
 */
export function evaluateRules(rules: readonly RuleDefinition[], facts: unknown): RuleEvaluation {
  const results = rules.map(rule => evaluateOne(rule, facts));
  const counts: Record<CheckStatus, number> = { PASS: 0, WARN: 0, FAIL: 0, SKIP: 0 };
  for (const result of results) {
    counts[result.status] += 1;
  }
  return {
    results,
    counts,
    score: healthScore(results),
    overallStatus: overallStatus(results),
  };
}

/**
 * @brief 评估单条规则。平台不符、离线或缺字段时传播 SKIP。
 * @param rule 规则定义。
 * @param facts 事实根。
 * @returns 检查结果。
 */
export function evaluateOne(rule: RuleDefinition, facts: unknown): RuleCheckResult {
  const platform = readFact(facts, 'device.platform').value;
  if (rule.platforms && !rule.platforms.includes(platform as 'android' | 'ios')) {
    return skipped(rule, 'UNSUPPORTED_BY_OS');
  }
  if (rule.requiresOnline) {
    const online = readFact(facts, 'network.isConnected').value === true;
    if (!online) {
      return skipped(rule, 'OFFLINE');
    }
  }
  if (referencesUnsupported(rule.passCondition, facts)) {
    return skipped(rule, 'UNSUPPORTED_BY_OS');
  }
  const passed = evalGroup(rule.passCondition, facts);
  const actual = firstActual(rule.passCondition, facts);
  if (passed) {
    return {
      ruleId: rule.id,
      category: rule.category,
      title: rule.title,
      severity: rule.severity,
      status: 'PASS',
      actualValue: actual,
      expectedText: rule.expectedText,
      reason: 'PASS',
      remediation: null,
    };
  }
  const status: CheckStatus = rule.severity === 'INFO' ? 'WARN' : 'FAIL';
  return {
    ruleId: rule.id,
    category: rule.category,
    title: rule.title,
    severity: rule.severity,
    status,
    actualValue: actual,
    expectedText: rule.expectedText,
    reason: status,
    remediation: rule.remediation,
  };
}

/**
 * @brief 计算健康分。SKIP 不进入分母，WARN 记半分。
 * @param results 检查结果。
 * @returns 0 到 100 的整数分数。
 */
export function healthScore(results: readonly RuleCheckResult[]): number {
  const applicable = results.filter(item => item.status !== 'SKIP');
  if (applicable.length === 0) {
    return 100;
  }
  const points = applicable.reduce((sum, item) => {
    if (item.status === 'PASS') {
      return sum + 1;
    }
    if (item.status === 'WARN') {
      return sum + 0.5;
    }
    return sum;
  }, 0);
  return Math.round((100 * points) / applicable.length);
}

/**
 * @brief 由失败级别汇总总体状态。
 * @param results 检查结果。
 * @returns 健康、警告或严重。
 */
export function overallStatus(results: readonly RuleCheckResult[]): 'HEALTHY' | 'WARNING' | 'CRITICAL' {
  if (results.some(item => item.status === 'FAIL' && item.severity === 'CRITICAL')) {
    return 'CRITICAL';
  }
  if (results.some(item => item.status === 'FAIL' || item.status === 'WARN')) {
    return 'WARNING';
  }
  return 'HEALTHY';
}

/**
 * @brief 生成 SKIP 结果。
 * @param rule 规则。
 * @param reason 跳过原因。
 * @returns 检查结果。
 */
function skipped(rule: RuleDefinition, reason: string): RuleCheckResult {
  return {
    ruleId: rule.id,
    category: rule.category,
    title: rule.title,
    severity: rule.severity,
    status: 'SKIP',
    actualValue: null,
    expectedText: rule.expectedText,
    reason,
    remediation: null,
  };
}

/**
 * @brief 条件是否引用了平台不支持的字段。
 * @param group 条件组。
 * @param facts 事实根。
 * @returns 存在不支持字段时为真。
 */
function referencesUnsupported(group: ConditionGroup, facts: unknown): boolean {
  return leaves(group).some(leaf => readFact(facts, leaf.factPath).unsupported);
}

/**
 * @brief 展开条件组中的叶子。
 * @param node 条件节点。
 * @returns 叶子列表。
 */
function leaves(node: ConditionGroup | LeafCondition): LeafCondition[] {
  if ('factPath' in node) {
    return [node];
  }
  return [...(node.all ?? []), ...(node.any ?? [])].flatMap(child =>
    leaves(child as ConditionGroup | LeafCondition),
  );
}

/**
 * @brief 求值条件组。
 * @param group 条件组。
 * @param facts 事实根。
 * @returns 是否通过。
 */
function evalGroup(group: ConditionGroup, facts: unknown): boolean {
  const allOk = (group.all ?? []).every(child => evalNode(child, facts));
  const anyOk = group.any ? group.any.some(child => evalNode(child, facts)) : true;
  if (group.all && group.any) {
    return allOk && anyOk;
  }
  if (group.any && !group.all) {
    return anyOk;
  }
  return allOk;
}

/**
 * @brief 求值叶子或嵌套分组。
 * @param node 条件节点。
 * @param facts 事实根。
 * @returns 是否通过。
 */
function evalNode(node: LeafCondition | ConditionGroup, facts: unknown): boolean {
  if ('factPath' in node) {
    return evalLeaf(node, facts);
  }
  return evalGroup(node, facts);
}

/**
 * @brief 求值叶子条件。缺失字段视为不通过。
 * @param leaf 叶子条件。
 * @param facts 事实根。
 * @returns 是否通过。
 */
function evalLeaf(leaf: LeafCondition, facts: unknown): boolean {
  const read = readFact(facts, leaf.factPath);
  if (!read.found && leaf.operator !== 'exists') {
    return false;
  }
  const actual = read.value;
  switch (leaf.operator) {
    case 'exists':
      return read.found && actual !== null && actual !== undefined && actual !== '';
    case 'eq':
      return actual === leaf.value;
    case 'neq':
      return actual !== leaf.value;
    case 'gt':
      return typeof actual === 'number' && typeof leaf.value === 'number' && actual > leaf.value;
    case 'gte':
      return typeof actual === 'number' && typeof leaf.value === 'number' && actual >= leaf.value;
    case 'lt':
      return typeof actual === 'number' && typeof leaf.value === 'number' && actual < leaf.value;
    case 'lte':
      return typeof actual === 'number' && typeof leaf.value === 'number' && actual <= leaf.value;
    case 'in':
      return Array.isArray(leaf.value) && leaf.value.includes(actual);
    case 'notIn':
      return Array.isArray(leaf.value) && !leaf.value.includes(actual);
    case 'contains':
      return typeof actual === 'string' && typeof leaf.value === 'string' && actual.includes(leaf.value);
    case 'matchesRegex':
      return typeof actual === 'string' && typeof leaf.value === 'string' && new RegExp(leaf.value).test(actual);
    default:
      return false;
  }
}

/**
 * @brief 取条件中第一条叶子的实际值，供结果展示。
 * @param group 条件组。
 * @param facts 事实根。
 * @returns 实际值。
 */
function firstActual(group: ConditionGroup, facts: unknown): unknown {
  const leaf = leaves(group)[0];
  return leaf ? readFact(facts, leaf.factPath).value : null;
}
