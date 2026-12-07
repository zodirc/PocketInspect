/**
 * @file src/domain/agent/runner/DoomLoopGuard.ts
 * @brief 拦截同一会话内第三次完全相同的工具调用。
 */

import { canonicalJson } from '../../../utils/canonicalJson';
import { sha256Hex } from '../../../utils/sha256';

/**
 * @brief 死循环守卫返回值。
 */
export interface DoomLoopCheck {
  blocked: boolean;
  signature: string;
  seen: number;
}

/**
 * @brief 按工具名和规范化参数计数。第三次起直接熔断。
 */
export class DoomLoopGuard {
  private readonly seen = new Map<string, number>();

  /**
   * @brief 记录一次调用并判断是否熔断。
   * @param toolName 工具名。
   * @param args 参数对象。
   * @returns 是否拦截。
   */
  inspect(toolName: string, args: unknown): DoomLoopCheck {
    const signature = sha256Hex(`${toolName}${canonicalJson(args)}`);
    const count = (this.seen.get(signature) ?? 0) + 1;
    this.seen.set(signature, count);
    return { blocked: count >= 3, signature, seen: count };
  }

  /**
   * @brief 按历史工具调用回放计数，使恢复后的下一次相同调用仍落在正确次数上。
   * @param calls 已发生的助手工具调用。
   */
  replay(calls: readonly { name: string; argumentsJson: string }[]): void {
    for (const call of calls) {
      let args: unknown = {};
      try {
        args = JSON.parse(call.argumentsJson) as unknown;
      } catch {
        args = {};
      }
      this.inspect(call.name, args);
    }
  }
}

/**
 * @brief 熔断时回给模型的固定说明。
 */
export const DOOM_LOOP_MESSAGE =
  'TOOL_LOOP_BLOCKED: 该工具与相同参数已连续执行 2 次且结果一致，请基于已有结果推理或调整探测维度';
