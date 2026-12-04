/**
 * @file src/app/runtime.ts
 * @brief 组合离线巡检、报告仓库、记忆与模型客户端。
 */

import { BaselineOrchestrator } from '../domain/capabilities/BaselineOrchestrator';
import { ReportRepository } from '../domain/capabilities/report/ReportRepository';
import { createDiagnosticTools } from '../domain/capabilities/tools/createDiagnosticTools';
import type { ToolSessionView } from '../domain/capabilities/tools/toolDeps';
import { DiagnosticToolRegistry } from '../domain/capabilities/tools/DiagnosticToolRegistry';
import { DiagnosticMemoryManager } from '../domain/agent/memory/DiagnosticMemoryManager';
import { ModelProfileStore } from '../domain/llm/ModelProfileStore';
import { UnifiedLlmClient } from '../domain/llm/UnifiedLlmClient';
import type { NativeGateway } from '../services/native/ports';

/**
 * @brief 界面通过 store 使用的运行时。
 */
export interface AppRuntime {
  gateway: NativeGateway;
  orchestrator: BaselineOrchestrator;
  reports: ReportRepository;
  memory: DiagnosticMemoryManager;
  profiles: ModelProfileStore;
  registry: DiagnosticToolRegistry;
  sessionBridge: { current: ToolSessionView };
  llm: UnifiedLlmClient;
}

/**
 * @brief 用原生网关组装运行时。
 * @param gateway 原生网关。
 * @returns 运行时。
 */
export function createAppRuntime(gateway: NativeGateway): AppRuntime {
  const reports = new ReportRepository(gateway.storage);
  const memory = new DiagnosticMemoryManager(gateway.storage);
  const sessionBridge: { current: ToolSessionView } = { current: { plan: [] } };
  return {
    gateway,
    orchestrator: new BaselineOrchestrator(gateway),
    reports,
    memory,
    profiles: new ModelProfileStore(gateway.storage),
    registry: createDiagnosticTools({
      gateway,
      reports,
      baselines: memory,
      notes: memory,
      session: () => sessionBridge.current,
    }),
    sessionBridge,
    llm: new UnifiedLlmClient(gateway.llm),
  };
}
