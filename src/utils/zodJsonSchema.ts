/**
 * @file src/utils/zodJsonSchema.ts
 * @brief 将本项目使用的 Zod 子集导出为稳定 JSON Schema。
 */

import type { ZodTypeAny } from 'zod';

/**
 * @brief 读取 Zod 内部定义。仅覆盖对象、标量、枚举与数组。
 */
interface ZodDefView {
  typeName: string;
  description?: string;
  checks?: Array<{ kind: string; value?: number }>;
  values?: string[];
  value?: unknown;
  type?: ZodTypeAny;
  innerType?: ZodTypeAny;
  defaultValue?: () => unknown;
  shape?: () => Record<string, ZodTypeAny>;
}

/**
 * @brief 把 Zod 模式转换为 JSON Schema，对象键按字母序输出。
 * @param schema Zod 模式。
 * @returns JSON Schema 对象。
 */
export function zodToJsonSchema(schema: ZodTypeAny): Record<string, unknown> {
  const def = schema._def as ZodDefView;
  const description = schema.description ?? def.description;
  switch (def.typeName) {
    case 'ZodString':
      return decorate({ type: 'string' }, description);
    case 'ZodNumber':
      return decorate(numberSchema(def), description);
    case 'ZodBoolean':
      return decorate({ type: 'boolean' }, description);
    case 'ZodEnum':
      return decorate({ type: 'string', enum: [...(def.values ?? [])] }, description);
    case 'ZodLiteral':
      return decorate({ const: def.value }, description);
    case 'ZodArray':
      return decorate(
        { type: 'array', items: def.type ? zodToJsonSchema(def.type) : {} },
        description,
      );
    case 'ZodOptional':
      return def.innerType ? zodToJsonSchema(def.innerType) : {};
    case 'ZodDefault': {
      const inner = def.innerType ? zodToJsonSchema(def.innerType) : {};
      return { ...inner, default: def.defaultValue?.() };
    }
    case 'ZodObject':
      return decorate(objectSchema(def), description);
    default:
      return decorate({}, description ?? def.typeName);
  }
}

/**
 * @brief 导出数字模式及最小最大值约束。
 * @param def Zod 定义。
 * @returns JSON Schema 片段。
 */
function numberSchema(def: ZodDefView): Record<string, unknown> {
  const out: Record<string, unknown> = { type: 'number' };
  for (const check of def.checks ?? []) {
    if (check.kind === 'min') {
      out.minimum = check.value;
    }
    if (check.kind === 'max') {
      out.maximum = check.value;
    }
    if (check.kind === 'int') {
      out.type = 'integer';
    }
  }
  return out;
}

/**
 * @brief 导出对象模式，必填字段按字母序排列以保证缓存前缀稳定。
 * @param def Zod 定义。
 * @returns JSON Schema 片段。
 */
function objectSchema(def: ZodDefView): Record<string, unknown> {
  const shape = def.shape?.() ?? {};
  const keys = Object.keys(shape).sort();
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const key of keys) {
    const field = shape[key];
    properties[key] = zodToJsonSchema(field);
    const typeName = (field._def as ZodDefView).typeName;
    if (typeName !== 'ZodOptional' && typeName !== 'ZodDefault') {
      required.push(key);
    }
  }
  return { type: 'object', properties, required, additionalProperties: false };
}

/**
 * @brief 在模式上附加描述。
 * @param schema 模式对象。
 * @param description 可选描述。
 * @returns 附带描述的模式。
 */
function decorate(schema: Record<string, unknown>, description?: string): Record<string, unknown> {
  if (!description) {
    return schema;
  }
  return { ...schema, description };
}
