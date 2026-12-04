/**
 * @file src/domain/capabilities/tools/createDiagnosticTools.ts
 * @brief 注册九个与离线巡检同源的诊断工具。
 */

import { z } from 'zod';
import type { DiagnosticToolDefinition, InvestigationHypothesis } from '../../../types/agent';
import { toInspectionFacts } from '../collectors/normalize';
import { loadBuiltinRules } from '../rules/loadBuiltinRules';
import { evaluateRules } from '../rules/RuleEvaluator';
import { archiveLine, compactDns, compactHttp, compactTcp } from './formatters';
import { DiagnosticToolRegistry } from './DiagnosticToolRegistry';
import type { DiagnosticToolDeps } from './toolDeps';
import { evaluateHostPolicy, parseHttpTarget, strictestDecision, TARGET_LIMITS } from './targetPolicy';

const allow = { policy: 'ALLOW' as const };

/**
 * @brief 创建工具注册表。
 * @param deps 网关、报告、基线与会话切片。
 * @returns 工具注册表。
 */
export function createDiagnosticTools(deps: DiagnosticToolDeps): DiagnosticToolRegistry {
  const tools: DiagnosticToolDefinition<any, any>[] = [
    planTool(deps),
    snapshotTool(deps),
    rulesTool(deps),
    dnsTool(deps),
    tcpTool(deps),
    httpTool(deps),
    baselineTool(deps),
    historyTool(deps),
    noteTool(deps),
  ];
  return new DiagnosticToolRegistry(tools);
}

/**
 * @brief 假设清单工具，只改内存中的计划。
 * @param deps 工具依赖。
 * @returns 工具定义。
 */
function planTool(deps: DiagnosticToolDeps): DiagnosticToolDefinition<any, any> {
  const inputSchema = z.object({
    hypotheses: z
      .array(
        z.object({
          id: z.string().min(1),
          hypothesis: z.string().min(1),
          status: z.enum(['pending', 'verifying', 'confirmed', 'ruled_out']),
          evidenceSummary: z.string().optional(),
        }),
      )
      .min(1)
      .max(5),
  });
  return {
    name: 'update_investigation_plan',
    description: '创建或更新当前排障假设清单。状态取 pending、verifying、confirmed、ruled_out。',
    inputSchema,
    concurrencySafe: false,
    evaluatePolicy: () => allow,
    async execute(input) {
      const hypotheses = input.hypotheses as InvestigationHypothesis[];
      deps.session().plan.splice(0, deps.session().plan.length, ...hypotheses);
      const view = hypotheses.map(item => `${item.status} ${item.id}: ${item.hypothesis}`).join('\n');
      return { llmCompactView: view, uiArtifactPayload: hypotheses, archiveLine: archiveLine('update_investigation_plan', view) };
    },
  };
}

/**
 * @brief 设备与环境快照工具。
 * @param deps 工具依赖。
 * @returns 工具定义。
 */
function snapshotTool(deps: DiagnosticToolDeps): DiagnosticToolDefinition<any, any> {
  const inputSchema = z.object({
    scope: z.enum(['device', 'environment', 'network_state', 'all']).default('all'),
  });
  return {
    name: 'get_device_and_env_snapshot',
    description: '按 device、environment、network_state 或 all 读取标准化快照。不支持的字段标记 UNSUPPORTED_BY_OS。',
    inputSchema,
    concurrencySafe: true,
    evaluatePolicy: () => allow,
    async execute(input, signal) {
      assertActive(signal);
      const [device, environment, network] = await Promise.all([
        deps.gateway.inspector.getDeviceInfo(),
        deps.gateway.inspector.getEnvironmentInfo(),
        deps.gateway.inspector.getNetworkState(),
      ]);
      const facts = toInspectionFacts(device, environment, network);
      deps.session().facts = facts;
      const payload =
        input.scope === 'device'
          ? facts.device
          : input.scope === 'environment'
            ? facts.environment
            : input.scope === 'network_state'
              ? facts.network
              : facts;
      const view = JSON.stringify(summarizeFacts(facts, input.scope));
      return { llmCompactView: view, uiArtifactPayload: payload, archiveLine: archiveLine('get_device_and_env_snapshot', view) };
    },
  };
}

/**
 * @brief 对最新快照运行内置规则。
 * @param deps 工具依赖。
 * @returns 工具定义。
 */
function rulesTool(deps: DiagnosticToolDeps): DiagnosticToolDefinition<any, any> {
  return {
    name: 'run_baseline_rules',
    description: '对最新设备与网络快照执行本地规则，返回健康分和 FAIL/WARN 项。',
    inputSchema: z.object({ refresh: z.boolean().default(true) }),
    concurrencySafe: true,
    evaluatePolicy: () => allow,
    async execute(input, signal) {
      assertActive(signal);
      if (input.refresh || !deps.session().facts) {
        const [device, environment, network] = await Promise.all([
          deps.gateway.inspector.getDeviceInfo(),
          deps.gateway.inspector.getEnvironmentInfo(),
          deps.gateway.inspector.getNetworkState(),
        ]);
        deps.session().facts = toInspectionFacts(device, environment, network);
      }
      const evaluation = evaluateRules(loadBuiltinRules(), deps.session().facts);
      const abnormal = evaluation.results.filter(item => item.status === 'FAIL' || item.status === 'WARN');
      const view = JSON.stringify({
        score: evaluation.score,
        overallStatus: evaluation.overallStatus,
        counts: evaluation.counts,
        abnormal: abnormal.map(item => ({ id: item.ruleId, status: item.status, title: item.title, actual: item.actualValue })),
      });
      return { llmCompactView: view, uiArtifactPayload: evaluation, archiveLine: archiveLine('run_baseline_rules', view) };
    },
  };
}

/**
 * @brief DNS 解析工具。
 * @param deps 工具依赖。
 * @returns 工具定义。
 */
function dnsTool(deps: DiagnosticToolDeps): DiagnosticToolDefinition<any, any> {
  const inputSchema = z.object({
    hosts: z.array(z.string().min(1)).min(1).max(TARGET_LIMITS.dns),
    timeoutMs: z.number().int().min(200).max(8000).default(3000),
  });
  return {
    name: 'resolve_dns',
    description: '对 1 到 5 个域名执行 POSIX DNS 解析并返回耗时、地址与错误码。',
    inputSchema,
    concurrencySafe: true,
    evaluatePolicy: (input, grants) =>
      strictestDecision(
        input.hosts.map((host: string) => evaluateHostPolicy(host, undefined, grants, input.hosts.length, TARGET_LIMITS.dns)),
      ),
    async execute(input, signal) {
      assertActive(signal);
      const items = await deps.gateway.netProbe.resolveDns(input.hosts, input.timeoutMs);
      const view = compactDns(items);
      return { llmCompactView: view, uiArtifactPayload: items, archiveLine: archiveLine('resolve_dns', view) };
    },
  };
}

/**
 * @brief TCP 握手工具。
 * @param deps 工具依赖。
 * @returns 工具定义。
 */
function tcpTool(deps: DiagnosticToolDeps): DiagnosticToolDefinition<any, any> {
  const inputSchema = z.object({
    targets: z
      .array(
        z.object({
          host: z.string().min(1),
          port: z.number().int().min(1).max(65535),
          sampleCount: z.number().int().min(1).max(5).default(3),
        }),
      )
      .min(1)
      .max(TARGET_LIMITS.tcp),
    timeoutMs: z.number().int().min(200).max(8000).default(3000),
  });
  return {
    name: 'probe_tcp_connectivity',
    description: '对最多 6 组主机和端口做非阻塞 TCP 握手，返回最小、平均、最大 RTT 与丢包率。',
    inputSchema,
    concurrencySafe: true,
    evaluatePolicy: (input, grants) =>
      strictestDecision(
        input.targets.map((target: { host: string; port: number }) =>
          evaluateHostPolicy(target.host, target.port, grants, input.targets.length, TARGET_LIMITS.tcp),
        ),
      ),
    async execute(input, signal) {
      assertActive(signal);
      const items = await deps.gateway.netProbe.probeTcpBatch(input.targets, input.timeoutMs);
      const view = compactTcp(items);
      return { llmCompactView: view, uiArtifactPayload: items, archiveLine: archiveLine('probe_tcp_connectivity', view) };
    },
  };
}

/**
 * @brief HTTP 分段计时工具。
 * @param deps 工具依赖。
 * @returns 工具定义。
 */
function httpTool(deps: DiagnosticToolDeps): DiagnosticToolDefinition<any, any> {
  const inputSchema = z.object({
    urls: z.array(z.string().min(1)).min(1).max(TARGET_LIMITS.http),
    timeoutMs: z.number().int().min(200).max(8000).default(4000),
  });
  return {
    name: 'probe_http_timing',
    description: '对 1 到 4 个 http 或 https 地址做无缓存探测，返回状态码、协议、TLS 与分段耗时。',
    inputSchema,
    concurrencySafe: true,
    evaluatePolicy: (input, grants) =>
      strictestDecision(
        input.urls.map((url: string) => {
          const parsed = parseHttpTarget(url);
          if (!parsed || (parsed.protocol !== 'http' && parsed.protocol !== 'https')) {
            return { policy: 'DENY' as const, reason: `仅允许 http 或 https：${url}` };
          }
          return evaluateHostPolicy(parsed.host, parsed.port, grants, input.urls.length, TARGET_LIMITS.http);
        }),
      ),
    async execute(input, signal) {
      assertActive(signal);
      const items = await deps.gateway.inspector.probeHttp(input.urls, input.timeoutMs);
      const view = compactHttp(items);
      return { llmCompactView: view, uiArtifactPayload: items, archiveLine: archiveLine('probe_http_timing', view) };
    },
  };
}

/**
 * @brief 与同网络类型健康基线对比。
 * @param deps 工具依赖。
 * @returns 工具定义。
 */
function baselineTool(deps: DiagnosticToolDeps): DiagnosticToolDefinition<any, any> {
  const inputSchema = z.object({
    dnsMs: z.number().optional(),
    tcpMs: z.number().optional(),
    tlsMs: z.number().optional(),
    availableStorageBytes: z.number().optional(),
  });
  return {
    name: 'compare_with_baseline',
    description: '把当前 DNS、TCP、TLS 或可用存储与同网络画像的历史健康基线做百分比对比。',
    inputSchema,
    concurrencySafe: true,
    evaluatePolicy: () => allow,
    async execute(input) {
      const network = deps.session().facts?.network;
      if (!network) {
        return { llmCompactView: '尚无网络快照，请先调用 get_device_and_env_snapshot', uiArtifactPayload: null };
      }
      const key = deps.baselines.profileKey(network);
      const profile = await deps.baselines.read(key);
      if (!profile) {
        return { llmCompactView: `网络画像 ${key} 尚无健康基线`, uiArtifactPayload: { profileKey: key, profile: null } };
      }
      const deltas = {
        dns: delta(input.dnsMs, profile.dnsMs),
        tcp: delta(input.tcpMs, profile.tcpMs),
        tls: delta(input.tlsMs, profile.tlsMs),
        storage: delta(input.availableStorageBytes, profile.availableStorageBytes),
      };
      const view = JSON.stringify({ profileKey: key, sampleCount: profile.sampleCount, deltas });
      return { llmCompactView: view, uiArtifactPayload: { profile, deltas }, archiveLine: archiveLine('compare_with_baseline', view) };
    },
  };
}

/**
 * @brief 检索历史报告。
 * @param deps 工具依赖。
 * @returns 工具定义。
 */
function historyTool(deps: DiagnosticToolDeps): DiagnosticToolDefinition<any, any> {
  const inputSchema = z.object({
    status: z.enum(['HEALTHY', 'WARNING', 'CRITICAL']).optional(),
    sinceIso: z.string().optional(),
    untilIso: z.string().optional(),
    reportId: z.string().optional(),
    includeAbnormal: z.boolean().default(false),
  });
  return {
    name: 'query_diagnostic_history',
    description: '按状态、时间或报告标识检索历史巡检摘要；可附带指定报告的异常规则。',
    inputSchema,
    concurrencySafe: true,
    evaluatePolicy: () => allow,
    async execute(input) {
      const index = await deps.reports.query({
        status: input.status,
        sinceIso: input.sinceIso,
        untilIso: input.untilIso,
        reportId: input.reportId,
      });
      let abnormal: unknown[] = [];
      if (input.includeAbnormal && input.reportId) {
        const report = await deps.reports.get(input.reportId);
        abnormal = (report?.ruleResults ?? []).filter(item => item.status === 'FAIL' || item.status === 'WARN');
      }
      const view = JSON.stringify({
        count: index.length,
        items: index.slice(0, 20).map(item => ({
          id: item.id,
          status: item.overallStatus,
          title: item.title,
          at: item.createdAtIso,
        })),
        abnormal,
      });
      return { llmCompactView: view, uiArtifactPayload: { index, abnormal }, archiveLine: archiveLine('query_diagnostic_history', view) };
    },
  };
}

/**
 * @brief 写入跨会话设备备忘，单条限 200 字。
 * @param deps 工具依赖。
 * @returns 工具定义。
 */
function noteTool(deps: DiagnosticToolDeps): DiagnosticToolDefinition<any, any> {
  const inputSchema = z.object({ text: z.string().min(1).max(200) });
  return {
    name: 'save_diagnostic_note',
    description: '记录跨会话仍有效的设备或网络环境备忘，单条不超过 200 字，最多 30 条。',
    inputSchema,
    concurrencySafe: false,
    evaluatePolicy: () => allow,
    async execute(input) {
      const note = await deps.notes.add(input.text);
      const view = `已保存备忘 ${note.id}：${note.text}`;
      return { llmCompactView: view, uiArtifactPayload: note, archiveLine: archiveLine('save_diagnostic_note', view) };
    },
  };
}

/**
 * @brief 中止信号已触发时拒绝继续执行。
 * @param signal 中止信号。
 */
function assertActive(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new Error('INTERRUPTED');
  }
}

/**
 * @brief 计算相对基线的偏差百分比。
 * @param current 当前值。
 * @param baseline 基线值。
 * @returns 偏差描述。
 */
function delta(current: number | undefined, baseline: number): { baseline: number; current?: number; deltaPercent: number | null } {
  if (current === undefined || baseline === 0) {
    return { baseline, current, deltaPercent: null };
  }
  return { baseline, current, deltaPercent: Math.round(((current - baseline) / baseline) * 1000) / 10 };
}

/**
 * @brief 按范围生成给模型的短快照。
 * @param facts 巡检事实。
 * @param scope 范围。
 * @returns 短对象。
 */
function summarizeFacts(facts: NonNullable<ReturnType<DiagnosticToolDeps['session']>['facts']>, scope: string) {
  const device = {
    platform: facts.device.platform,
    model: facts.device.modelName,
    os: facts.device.osVersion,
    storageFree: facts.device.availableStorageBytes,
    memoryFree: facts.device.availableMemoryBytes,
    securityPatch: facts.device.securityPatch,
  };
  const environment = {
    emulator: facts.environment.isEmulator,
    lowPower: facts.environment.isLowPowerMode,
    devMode: facts.environment.isDevModeEnabled,
    debugger: facts.environment.isDebuggerAttached,
  };
  const network = {
    connected: facts.network.isConnected,
    type: facts.network.connectionType,
    vpn: facts.network.isVpnActive,
    proxy: facts.network.isProxyConfigured,
    proxyPort: facts.network.proxyPort,
  };
  if (scope === 'device') {
    return device;
  }
  if (scope === 'environment') {
    return environment;
  }
  if (scope === 'network_state') {
    return network;
  }
  return { device, environment, network };
}
