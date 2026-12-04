/**
 * @file src/domain/agent/runner/ToolDispatcher.ts
 * @brief 以最多四个并发执行只读工具，状态写工具串行执行。
 */

import type { DiagnosticToolRegistry } from '../../capabilities/tools/DiagnosticToolRegistry';
import type { ToolExecutionOutcome, UnifiedToolCall } from '../../../types';
import { createId, nowIso } from '../../../utils/ids';

/**
 * @brief 单工具硬超时。
 */
export const TOOL_TIMEOUT_MS = 8000;

/**
 * @brief 与 C++ 线程池对齐的只读并发上限。
 */
export const MAX_TOOL_CONCURRENCY = 4;

/**
 * @brief 待执行的一次工具调用。
 */
export interface PlannedToolCall {
  call: { id: string; name: string; arguments: unknown };
  input: unknown;
}

/**
 * @brief 执行一批工具。单个失败会变成结构化错误，不中断其余调用。
 * @param registry 工具注册表。
 * @param planned 已通过门禁的调用。
 * @param parentSignal 会话中止信号。
 * @returns 与计划顺序一致的结果。
 */
export async function dispatchToolBatch(
  registry: DiagnosticToolRegistry,
  planned: readonly PlannedToolCall[],
  parentSignal: AbortSignal,
): Promise<ToolExecutionOutcome[]> {
  const results = new Array<ToolExecutionOutcome>(planned.length);
  const safe: number[] = [];
  const unsafe: number[] = [];
  planned.forEach((item, index) => {
    const tool = registry.get(item.call.name);
    if (tool?.concurrencySafe) {
      safe.push(index);
    } else {
      unsafe.push(index);
    }
  });
  for (const index of unsafe) {
    results[index] = await runOne(registry, planned[index], parentSignal);
  }
  await mapPool(safe, MAX_TOOL_CONCURRENCY, async index => {
    results[index] = await runOne(registry, planned[index], parentSignal);
  });
  return results;
}

/**
 * @brief 在超时内执行一个工具。
 * @param registry 注册表。
 * @param planned 调用。
 * @param parentSignal 父级中止信号。
 * @returns 双视图结果。
 */
async function runOne(
  registry: DiagnosticToolRegistry,
  planned: PlannedToolCall,
  parentSignal: AbortSignal,
): Promise<ToolExecutionOutcome> {
  const started = Date.now();
  const tool = registry.get(planned.call.name);
  if (!tool) {
    return errorOutcome(planned, started, 'ERR_UNKNOWN', `未知工具 ${planned.call.name}`);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TOOL_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  parentSignal.addEventListener('abort', onAbort);
  try {
    const output = await tool.execute(planned.input, controller.signal);
    return {
      toolCallId: planned.call.id,
      toolName: planned.call.name,
      isError: false,
      durationMs: Date.now() - started,
      llmCompactView: output.llmCompactView,
      uiArtifactPayload: output.uiArtifactPayload,
    };
  } catch (error) {
    const aborted = controller.signal.aborted;
    const message = aborted ? 'INTERRUPTED: 工具执行超时或被中止' : error instanceof Error ? error.message : String(error);
    return errorOutcome(planned, started, aborted ? 'ERR_TIMEOUT' : 'ERR_UNKNOWN', message);
  } finally {
    clearTimeout(timer);
    parentSignal.removeEventListener('abort', onAbort);
  }
}

/**
 * @brief 有界并发映射。
 * @param items 下标列表。
 * @param limit 并发上限。
 * @param worker 工作函数。
 */
async function mapPool(items: readonly number[], limit: number, worker: (index: number) => Promise<void>): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const current = cursor;
      cursor += 1;
      await worker(items[current]);
    }
  });
  await Promise.all(runners);
}

/**
 * @brief 构造失败结果。
 * @param planned 调用。
 * @param started 开始时间。
 * @param code 错误码。
 * @param message 说明。
 * @returns 失败结果。
 */
function errorOutcome(planned: PlannedToolCall, started: number, code: string, message: string): ToolExecutionOutcome {
  return {
    toolCallId: planned.call.id,
    toolName: planned.call.name,
    isError: true,
    durationMs: Date.now() - started,
    llmCompactView: message,
    errorCode: code,
    uiArtifactPayload: { id: createId('err'), at: nowIso(), message },
  };
}

/**
 * @brief 从统一工具调用安全解析参数 JSON。
 * @param call 工具调用。
 * @returns 参数对象；非法 JSON 时返回空对象。
 */
export function parseToolArguments(call: Pick<UnifiedToolCall, 'argumentsJson'>): unknown {
  try {
    return JSON.parse(call.argumentsJson) as unknown;
  } catch {
    return {};
  }
}
