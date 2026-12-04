/**
 * @file src/domain/capabilities/collectors/factPath.ts
 * @brief 按点路径读取事实，并识别平台不支持字段。
 */

import type { FieldMetricBool, FieldMetricString } from '../../../types/snapshot';

/**
 * @brief 路径读取结果。
 */
export interface FactRead {
  found: boolean;
  value: unknown;
  unsupported: boolean;
}

/**
 * @brief 判断值是否为带状态的指标。
 * @param value 任意值。
 * @returns 是否为指标对象。
 */
function isMetric(value: unknown): value is FieldMetricString | FieldMetricBool {
  return (
    typeof value === 'object' &&
    value !== null &&
    'status' in value &&
    'value' in value &&
    typeof (value as { status: unknown }).status === 'string'
  );
}

/**
 * @brief 读取事实路径。指标对象会展开为其 value，非 OK 状态记为不支持。
 * @param root 事实根对象。
 * @param path 点分路径，支持数字下标。
 * @returns 读取结果。
 */
export function readFact(root: unknown, path: string): FactRead {
  const parts = path.split('.').filter(Boolean);
  let current: unknown = root;
  for (const part of parts) {
    if (current === null || current === undefined) {
      return { found: false, value: undefined, unsupported: false };
    }
    if (Array.isArray(current)) {
      const index = Number(part);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) {
        return { found: false, value: undefined, unsupported: false };
      }
      current = current[index];
      continue;
    }
    if (typeof current !== 'object') {
      return { found: false, value: undefined, unsupported: false };
    }
    current = (current as Record<string, unknown>)[part];
  }
  if (isMetric(current)) {
    return {
      found: true,
      value: current.value,
      unsupported: current.status === 'UNSUPPORTED_BY_OS' || current.status === 'PERMISSION_DENIED',
    };
  }
  return { found: current !== undefined, value: current, unsupported: false };
}
