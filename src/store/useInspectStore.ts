/**
 * @file src/store/useInspectStore.ts
 * @brief 离线基线快检、模型配置与本机性能快照。
 */

import { create } from 'zustand';
import { parseImportedReport } from '../domain/capabilities/report/importReport';
import type { DiagnosticReportV2, ReportIndexItem } from '../types/report';
import type { LlmWireProtocol, ModelRoutingConfig } from '../types/llm';
import type { AppRuntime } from '../app/runtime';
import { perfRing, type PerfSpan } from '../services/native/perfRing';

/**
 * @brief 保存主力模型时的表单。密钥只在这一次调用里经过。
 */
export interface ProfileDraft {
  name: string;
  baseUrl: string;
  modelId: string;
  protocol: LlmWireProtocol;
  apiKey: string;
  allowPlainHttpLan: boolean;
  fast?: {
    name: string;
    baseUrl: string;
    modelId: string;
    protocol: LlmWireProtocol;
    apiKey: string;
    allowPlainHttpLan: boolean;
  };
}

/**
 * @brief 工作台状态。
 */
interface InspectState {
  runtime: AppRuntime | null;
  running: boolean;
  report: DiagnosticReportV2 | null;
  reportImported: boolean;
  reports: ReportIndexItem[];
  error: string | null;
  perf: PerfSpan[];
  bind: (runtime: AppRuntime) => void;
  runBaseline: () => Promise<void>;
  refreshReports: () => Promise<void>;
  loadReport: (reportId: string) => Promise<DiagnosticReportV2 | null>;
  exportReport: (reportId: string, format: 'json' | 'md') => Promise<boolean>;
  importReportText: (raw: string) => Promise<string | null>;
  saveProfile: (draft: ProfileDraft) => Promise<string>;
  testPrimaryConnection: () => Promise<string>;
  clearLocalMemory: () => Promise<void>;
  refreshPerf: () => void;
  exportPerf: () => string;
}

/**
 * @brief 一键巡检 store。健康报告会写入滚动基线。
 */
export const useInspectStore = create<InspectState>((set, get) => ({
  runtime: null,
  running: false,
  report: null,
  reportImported: false,
  reports: [],
  error: null,
  perf: [],
  bind: runtime => set({ runtime }),
  runBaseline: async () => {
    const runtime = get().runtime;
    if (!runtime) {
      return;
    }
    set({ running: true, error: null });
    try {
      const report = await runtime.orchestrator.run({
        repository: runtime.reports,
        onHealthyBaseline: item => runtime.memory.recordHealthy(item),
      });
      set({ report, reportImported: false, running: false });
    } catch (error) {
      set({ running: false, error: error instanceof Error ? error.message : '巡检失败' });
    }
  },
  refreshReports: async () => {
    const runtime = get().runtime;
    if (!runtime) {
      return;
    }
    set({ reports: await runtime.reports.list() });
  },
  loadReport: async reportId => {
    const runtime = get().runtime;
    if (!runtime) {
      return null;
    }
    return runtime.reports.get(reportId);
  },
  exportReport: async (reportId, format) => {
    const runtime = get().runtime;
    if (!runtime) {
      return false;
    }
    return runtime.reports.export(reportId, format);
  },
  importReportText: async raw => {
    const parsed = parseImportedReport(raw);
    if ('error' in parsed) {
      return parsed.error;
    }
    const runtime = get().runtime;
    if (runtime) {
      await runtime.reports.save(parsed.report);
      set({ report: parsed.report, reportImported: true, error: null, reports: await runtime.reports.list() });
    } else {
      set({ report: parsed.report, reportImported: true, error: null });
    }
    return null;
  },
  saveProfile: async draft => {
    const runtime = get().runtime;
    if (!runtime) {
      return '运行时尚未就绪';
    }
    const origin = originOf(draft.baseUrl);
    const mask = await runtime.gateway.llm.saveCredential('primary', origin, draft.allowPlainHttpLan, draft.apiKey);
    const routing: ModelRoutingConfig = {
      primaryProfile: {
        id: 'primary',
        name: draft.name,
        protocol: draft.protocol,
        baseUrl: draft.baseUrl,
        modelId: draft.modelId,
        contextWindowTokens: 128000,
        maxOutputTokens: 4096,
        keyMaskPreview: mask,
        allowPlainHttpLan: draft.allowPlainHttpLan,
      },
    };
    if (draft.fast && draft.fast.apiKey) {
      const fastOrigin = originOf(draft.fast.baseUrl);
      const fastMask = await runtime.gateway.llm.saveCredential('fast', fastOrigin, draft.fast.allowPlainHttpLan, draft.fast.apiKey);
      routing.fastProfile = {
        id: 'fast',
        name: draft.fast.name,
        protocol: draft.fast.protocol,
        baseUrl: draft.fast.baseUrl,
        modelId: draft.fast.modelId,
        contextWindowTokens: 32000,
        maxOutputTokens: 1024,
        keyMaskPreview: fastMask,
        allowPlainHttpLan: draft.fast.allowPlainHttpLan,
      };
    }
    await runtime.profiles.save(routing);
    return `已保存，密钥掩码 ${mask}`;
  },
  testPrimaryConnection: async () => {
    const runtime = get().runtime;
    if (!runtime) {
      return '运行时尚未就绪';
    }
    const routing = await runtime.profiles.load();
    if (!routing) {
      return '尚未配置模型';
    }
    await runtime.llm.testConnection(routing.primaryProfile);
    return '连通性测试已完成';
  },
  clearLocalMemory: async () => {
    const runtime = get().runtime;
    if (!runtime) {
      return;
    }
    await runtime.memory.clear();
    const keys = await runtime.gateway.storage.listDocumentKeys('sessions');
    await Promise.all(keys.map(key => runtime.gateway.storage.deleteJsonDocument('sessions', key)));
  },
  refreshPerf: () => set({ perf: perfRing.snapshot() }),
  exportPerf: () => perfRing.exportJson(),
}));

/**
 * @brief 从基址提取 scheme、主机与端口。
 * @param baseUrl 基址。
 * @returns 源站。
 */
function originOf(baseUrl: string): string {
  const match = /^(https?):\/\/([^/:]+)(?::(\d+))?/i.exec(baseUrl.trim());
  if (!match) {
    return baseUrl;
  }
  const port = match[3] ?? (match[1] === 'https' ? '443' : '80');
  return `${match[1]}://${match[2]}:${port}`;
}
