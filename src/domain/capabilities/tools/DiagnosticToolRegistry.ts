/**
 * @file src/domain/capabilities/tools/DiagnosticToolRegistry.ts
 * @brief 按名称索引诊断工具，并导出字母序稳定的 JSON Schema。
 */

import type { DiagnosticToolDefinition, PolicyDecision } from '../../../types/agent';
import type { LlmToolSchema } from '../../../types/llm';
import { zodToJsonSchema } from '../../../utils/zodJsonSchema';

/**
 * @brief 九个高内聚工具的注册表。
 */
export class DiagnosticToolRegistry {
  private readonly byName: Map<string, DiagnosticToolDefinition<unknown, unknown>>;

  /**
   * @brief 注册工具集合。
   * @param tools 工具定义。
   */
  constructor(tools: readonly DiagnosticToolDefinition<any, any>[]) {
    this.byName = new Map(tools.map(tool => [tool.name, tool as DiagnosticToolDefinition<unknown, unknown>]));
  }

  /**
   * @brief 按名称取得工具。
   * @param name 工具名。
   * @returns 工具定义或空。
   */
  get(name: string): DiagnosticToolDefinition<unknown, unknown> | undefined {
    return this.byName.get(name);
  }

  /**
   * @brief 按字母序列出全部工具。
   * @returns 工具列表。
   */
  list(): DiagnosticToolDefinition<unknown, unknown>[] {
    return [...this.byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * @brief 导出供模型使用的工具 Schema，顺序稳定。
   * @returns 工具 Schema 列表。
   */
  toolSchemas(): LlmToolSchema[] {
    return this.list().map(tool => ({
      name: tool.name,
      description: tool.description,
      parameters: zodToJsonSchema(tool.inputSchema),
    }));
  }

  /**
   * @brief 校验参数并评估门禁。失败时返回可读原因。
   * @param name 工具名。
   * @param rawInput 模型给出的参数。
   * @param grants 会话授权。
   * @returns 校验结果。
   */
  parseAndAuthorize(
    name: string,
    rawInput: unknown,
    grants: ReadonlySet<string>,
  ):
    | { ok: true; tool: DiagnosticToolDefinition<unknown, unknown>; input: unknown; decision: PolicyDecision }
    | { ok: false; message: string } {
    const tool = this.get(name);
    if (!tool) {
      return { ok: false, message: `未知工具 ${name}` };
    }
    const parsed = tool.inputSchema.safeParse(rawInput);
    if (!parsed.success) {
      return { ok: false, message: `参数不合法：${parsed.error.issues.map(issue => issue.message).join('; ')}` };
    }
    const decision = tool.evaluatePolicy(parsed.data, grants);
    return { ok: true, tool, input: parsed.data, decision };
  }
}
