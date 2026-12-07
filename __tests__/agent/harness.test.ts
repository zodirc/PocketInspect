/**
 * @file __tests__/agent/harness.test.ts
 * @brief 脱敏、门禁、死循环、孤立调用修复、微压缩与回放。
 */

import { createDiagnosticTools } from '../../src/domain/capabilities/tools/createDiagnosticTools';
import type { ToolSessionView } from '../../src/domain/capabilities/tools/toolDeps';
import { ReportRepository } from '../../src/domain/capabilities/report/ReportRepository';
import { ContextAssembler } from '../../src/domain/agent/context/ContextAssembler';
import { microCompact } from '../../src/domain/agent/context/Compactor';
import { INTERRUPTED_TOOL_CONTENT } from '../../src/domain/agent/context/repair';
import { DiagnosticMemoryManager } from '../../src/domain/agent/memory/DiagnosticMemoryManager';
import { PrivacySanitizer } from '../../src/domain/agent/privacy/PrivacySanitizer';
import { DiagnosticAgentRunner } from '../../src/domain/agent/runner/DiagnosticAgentRunner';
import { baselineCapturedAtMsFor } from '../../src/store/useAgentSessionStore';
import { DOOM_LOOP_MESSAGE } from '../../src/domain/agent/runner/DoomLoopGuard';
import { evaluateHostPolicy, parseHttpTarget } from '../../src/domain/capabilities/tools/targetPolicy';
import { MemoryReportStorage } from '../../src/services/native/memoryStorage';
import type { AgentMessage, DiagnosticSession } from '../../src/types/agent';
import type { LlmStreamRequest } from '../../src/services/native/ports';
import { UnifiedLlmClient } from '../../src/domain/llm/UnifiedLlmClient';
import { sha256Hex } from '../../src/utils/sha256';
import { facts, openAiProfile, rawDevice } from '../helpers/fixtures';
import { errorEvents, openAiSse, ScriptedLlmTransport } from '../helpers/scriptedTransport';

describe('Agent 确定性回放', () => {
  /**
   * @brief SHA-256 与已知向量对齐。
   */
  test('摘要算法与 abc 向量一致', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  /**
   * @brief 同一会话内私网地址保持稳定伪名，查询串凭据被去掉。
   */
  test('内网地址保序掩码并清洗凭据', () => {
    const sanitizer = new PrivacySanitizer();
    const options = { selfAddresses: ['192.168.31.105'], gatewayAddresses: ['192.168.31.1'] };
    const once = sanitizer.sanitize('本机 192.168.31.105 网关 192.168.31.1 token=abcd', options);
    const twice = sanitizer.sanitize('再次 192.168.31.105 与 192.168.31.1', options);
    expect(once).toContain('192.168.x.H1 [LAN_SELF]');
    expect(once).toContain('192.168.x.G1 [LAN_GW]');
    expect(once).not.toContain('192.168.31.105');
    expect(twice).toContain('192.168.x.H1 [LAN_SELF]');
    expect(sanitizer.sanitize('https://example.com/a?token=secret&x=1')).toContain('token=[REDACTED]');
    expect(sanitizer.restore(twice)).toContain('192.168.31.105');
  });

  /**
   * @brief 环回拒绝，私网询问，公网标准端口放行。
   */
  test('门禁区分拒绝、询问与放行', () => {
    expect(evaluateHostPolicy('127.0.0.1', 443, new Set(), 1, 6).policy).toBe('DENY');
    expect(evaluateHostPolicy('169.254.169.254', 80, new Set(), 1, 4).policy).toBe('DENY');
    expect(evaluateHostPolicy('localhost', undefined, new Set(), 1, 5).policy).toBe('DENY');
    const ask = evaluateHostPolicy('192.168.1.1', 443, new Set(), 1, 6);
    expect(ask.policy).toBe('ASK_USER');
    expect(evaluateHostPolicy('192.168.1.1', 443, new Set(['lan']), 1, 6).policy).toBe('ALLOW');
    expect(evaluateHostPolicy('example.com', 22, new Set(), 1, 6).policy).toBe('ASK_USER');
    expect(evaluateHostPolicy('example.com', 443, new Set(), 1, 6).policy).toBe('ALLOW');
    expect(parseHttpTarget('file:///etc/passwd')).toBeNull();
    expect(parseHttpTarget('javascript:alert(1)')).toBeNull();
  });

  /**
   * @brief 静态系统提示不随动态备忘变化。
   */
  test('静态前缀字节稳定，孤立工具调用会被补齐', async () => {
    const { registry } = buildTools();
    const assembler = new ContextAssembler(registry);
    const session = blankSession();
    session.messages.push({
      id: 'a1',
      role: 'assistant',
      content: '',
      toolCalls: [{ id: 'call_x', name: 'resolve_dns', argumentsJson: '{}' }],
      createdAtIso: '2026-12-04T00:00:00.000Z',
    });
    const first = assembler.prepare(session, new PrivacySanitizer(), [], '基线 A');
    const second = assembler.prepare(session, new PrivacySanitizer(), [{ id: 'n', text: '另一条备忘', createdAtIso: 't' }], '基线 B');
    expect(first.staticSystem).toBe(second.staticSystem);
    expect(JSON.stringify(first.tools)).toBe(JSON.stringify(second.tools));
    expect(first.messages[1].content).not.toBe(second.messages[1].content);
    const tool = first.messages.find(message => message.role === 'tool');
    expect(tool && 'content' in tool ? tool.content : '').toBe(INTERRUPTED_TOOL_CONTENT);
    expect(session.messages.some(message => message.role === 'tool')).toBe(false);
    const changed = await assembler.compactIfNeeded(session, 128_000, async () => {
      throw new Error('未超预算不应摘要');
    });
    expect(changed).toBe(false);
    expect(session.messages).toHaveLength(1);
  });

  /**
   * @brief 早期大工具输出被压成一行，最近四次保持原文。
   */
  test('微压缩只替换窗口之外的大工具结果', () => {
    const messages: AgentMessage[] = [];
    for (let index = 0; index < 6; index += 1) {
      messages.push({
        id: `u${index}`,
        role: 'user',
        content: `问题 ${index}`,
        createdAtIso: `2026-12-04T00:00:0${index}.000Z`,
      });
      messages.push({
        id: `t${index}`,
        role: 'tool',
        toolCallId: `c${index}`,
        toolName: 'probe_http_timing',
        content: `X${index}`.padEnd(420, '0'),
        archiveLine: `[已归档证据 #art_0${index}] probe_http_timing(https://api.example.com): status=200`,
        createdAtIso: `2026-12-04T00:00:0${index}.000Z`,
      });
    }
    const compacted = microCompact(messages);
    const toolBodies = compacted.filter(message => message.role === 'tool').map(message => message.content);
    expect(toolBodies[0].startsWith('[已归档证据')).toBe(true);
    expect(toolBodies[5].startsWith('X5')).toBe(true);
    expect(toolBodies.slice(-4).every(body => body.length > 300)).toBe(true);
  });

  /**
   * @brief 并发只读探测、内网拒绝反馈与第三次重复熔断。
   */
  test('回放并发探测、拒绝内网和死循环熔断', async () => {
    const inflight = { current: 0, max: 0 };
    const storage = new MemoryReportStorage();
    const memory = new DiagnosticMemoryManager(storage);
    const bridge: { current: ToolSessionView } = { current: { plan: [] } };
    const raw = rawDevice(true);
    const gateway = {
      storage,
      inspector: {
        getDeviceInfo: async () => raw.device,
        getEnvironmentInfo: async () => raw.environment,
        getNetworkState: async () => raw.network,
        probeHttp: async (urls: readonly string[]) => {
          inflight.current += 1;
          inflight.max = Math.max(inflight.max, inflight.current);
          await delay(30);
          inflight.current -= 1;
          return urls.map(url => ({
            url,
            reachable: true,
            statusCode: 200,
            protocol: 'h2',
            tlsVersion: 'TLSv1.3',
            dnsDurationMs: 12,
            tcpDurationMs: 20,
            tlsDurationMs: 30,
            ttfbDurationMs: 15,
            totalDurationMs: 77,
            errorCode: null,
            errorMessage: null,
          }));
        },
      },
      netProbe: {
        resolveDns: async (hosts: readonly string[]) => {
          inflight.current += 1;
          inflight.max = Math.max(inflight.max, inflight.current);
          await delay(30);
          inflight.current -= 1;
          return hosts.map(host => ({
            host,
            success: true,
            durationMs: 8,
            addresses: ['1.1.1.1'],
            errorCode: null,
            errorMessage: null,
          }));
        },
        probeTcpBatch: async () => {
          inflight.current += 1;
          inflight.max = Math.max(inflight.max, inflight.current);
          await delay(20);
          inflight.current -= 1;
          return [
            {
              host: '192.168.1.1',
              port: 443,
              reachable: true,
              rttMinMs: 1,
              rttAvgMs: 2,
              rttMaxMs: 3,
              packetLossRate: 0,
              errorCode: null,
            },
          ];
        },
      },
      llm: {} as never,
    };
    const registry = createDiagnosticTools({
      gateway,
      reports: new ReportRepository(storage),
      baselines: memory,
      notes: memory,
      session: () => bridge.current,
    });
    const transport = new ScriptedLlmTransport(scriptFor);
    const runner = new DiagnosticAgentRunner({
      registry,
      llm: new UnifiedLlmClient(transport, () => 0.5),
      memory,
      routing: { primaryProfile: openAiProfile() },
      sessionBridge: bridge,
      budget: { maxIterations: 8, maxSessionTokens: 80000 },
      isOnline: () => true,
      requestApproval: async pending => pending.map(item => ({ toolCallId: item.toolCallId, allow: false, rememberScope: false })),
    });
    const session = runner.createSession({
      title: '域名不通',
      baselineFacts: facts(true),
      baselineSummary: 'WIFI 直连，无 FAIL',
      baselineCapturedAtMs: Date.now(),
    });
    await runner.runTurn(session, 'example.com 打不开');
    expect(inflight.max).toBeGreaterThanOrEqual(2);
    expect(session.phase).toBe('COMPLETED');
    expect(session.messages.some(message => message.role === 'tool' && message.content.includes('USER_DECLINED_TARGET'))).toBe(true);
    expect(session.messages.some(message => message.content.includes(DOOM_LOOP_MESSAGE) || message.content.includes('TOOL_LOOP_BLOCKED'))).toBe(true);
    expect(session.conclusion?.rootCauseTitle).toBe('对端没有监听');
    const saved = await memory.loadSession(session.id);
    expect(saved?.id).toBe(session.id);
  });

  /**
   * @brief 离线启动不产生模型请求。
   */
  test('离线时本地短路', async () => {
    const storage = new MemoryReportStorage();
    const memory = new DiagnosticMemoryManager(storage);
    const bridge: { current: ToolSessionView } = { current: { plan: [] } };
    const transport = new ScriptedLlmTransport(() => {
      throw new Error('不应访问模型');
    });
    const runner = new DiagnosticAgentRunner({
      registry: createDiagnosticTools({
        gateway: emptyGateway(storage),
        reports: new ReportRepository(storage),
        baselines: memory,
        notes: memory,
        session: () => bridge.current,
      }),
      llm: new UnifiedLlmClient(transport),
      memory,
      routing: { primaryProfile: openAiProfile() },
      sessionBridge: bridge,
      isOnline: () => false,
      requestApproval: async () => [],
    });
    const session = await runner.runTurn(runner.createSession({ title: '离线' }), '为什么没网');
    expect(session.phase).toBe('COMPLETED');
    expect(session.conclusion?.rootCauseTitle).toBe('设备当前离线');
    expect(transport.requests).toHaveLength(0);
  });

  /**
   * @brief 传输层报离线时给出本地结论，而不是失败阶段。
   */
  test('传输返回 ERR_OFFLINE 时走本地结论', async () => {
    const storage = new MemoryReportStorage();
    const memory = new DiagnosticMemoryManager(storage);
    const bridge: { current: ToolSessionView } = { current: { plan: [] } };
    const transport = new ScriptedLlmTransport(() => errorEvents(0, 'ERR_OFFLINE'));
    const runner = new DiagnosticAgentRunner({
      registry: createDiagnosticTools({
        gateway: emptyGateway(storage),
        reports: new ReportRepository(storage),
        baselines: memory,
        notes: memory,
        session: () => bridge.current,
      }),
      llm: new UnifiedLlmClient(transport),
      memory,
      routing: { primaryProfile: openAiProfile() },
      sessionBridge: bridge,
      isOnline: () => true,
      requestApproval: async () => [],
    });
    const session = await runner.runTurn(runner.createSession({ title: '中途离线' }), '继续看一下');
    expect(session.phase).toBe('COMPLETED');
    expect(session.failure).toBeUndefined();
    expect(session.conclusion?.rootCauseTitle).toBe('设备当前离线');
    expect(session.conclusion?.summary).toContain('传输时网络不可达');
  });

  test('流式期间的纠偏在结论落定前进入下一轮', async () => {
    const storage = new MemoryReportStorage();
    const memory = new DiagnosticMemoryManager(storage);
    const bridge: { current: ToolSessionView } = { current: { plan: [] } };
    const conclusion = (title: string) =>
      openAiSse([
        {
          choices: [
            {
              delta: {
                content: `{"rootCauseTitle":"${title}","confidence":"HIGH","summary":"只根据已有证据","verifiedEvidenceIds":[],"remediations":[{"step":"保持观察","scope":"DEVICE_USER"}]}`,
              },
            },
          ],
        },
        '[DONE]',
      ]);
    const held: { session: DiagnosticSession | null } = { session: null };
    const runner = new DiagnosticAgentRunner({
      registry: createDiagnosticTools({
        gateway: emptyGateway(storage),
        reports: new ReportRepository(storage),
        baselines: memory,
        notes: memory,
        session: () => bridge.current,
      }),
      llm: new UnifiedLlmClient(
        new ScriptedLlmTransport((_request, index) => {
          if (index === 0 && held.session) {
            const snapshot = { ...held.session, pendingSteer: [] as string[] };
            runner.steer(snapshot, '补充：网关也超时');
          }
          return conclusion(index === 0 ? '先下的结论' : '对端没有监听');
        }),
      ),
      memory,
      routing: { primaryProfile: openAiProfile() },
      sessionBridge: bridge,
      isOnline: () => true,
      requestApproval: async () => [],
    });
    const session = runner.createSession({ title: '纠偏' });
    held.session = session;
    await runner.runTurn(session, '网络慢');
    expect(session.messages.some(message => message.role === 'user' && message.content === '补充：网关也超时')).toBe(true);
    expect(session.conclusion?.rootCauseTitle).toBe('对端没有监听');
  });

  test('后一轮替换前一轮后，取消和纠偏仍落在当前会话', async () => {
    const storage = new MemoryReportStorage();
    const memory = new DiagnosticMemoryManager(storage);
    const bridge: { current: ToolSessionView } = { current: { plan: [] } };
    const pending: Array<(events: ReturnType<typeof openAiSse>) => void> = [];
    const conclusion = (title: string) =>
      openAiSse([
        {
          choices: [
            {
              delta: {
                content: `{"rootCauseTitle":"${title}","confidence":"HIGH","summary":"只根据已有证据","verifiedEvidenceIds":[],"remediations":[{"step":"保持观察","scope":"DEVICE_USER"}]}`,
              },
            },
          ],
        },
        '[DONE]',
      ]);
    const runner = new DiagnosticAgentRunner({
      registry: createDiagnosticTools({
        gateway: emptyGateway(storage),
        reports: new ReportRepository(storage),
        baselines: memory,
        notes: memory,
        session: () => bridge.current,
      }),
      llm: new UnifiedLlmClient(new ScriptedLlmTransport(() => new Promise(resolve => pending.push(resolve)))),
      memory,
      routing: { primaryProfile: openAiProfile() },
      sessionBridge: bridge,
      isOnline: () => true,
      requestApproval: async () => [],
    });
    const session = runner.createSession({ title: '重叠' });
    const first = runner.runTurn(session, '网络慢');
    await waitUntil(() => pending.length === 1 && runner.activeSession(session.id) === session);
    const snapshot = { ...session, pendingSteer: [] as string[] };
    runner.cancel(snapshot);
    expect(session.phase).toBe('CANCELLED');
    expect(session.interrupted).toBe(true);
    expect(snapshot.phase).not.toBe('CANCELLED');
    const copy = { ...session, messages: [...session.messages], pendingSteer: [] as string[], pendingApprovals: [] as never[] };
    const second = runner.runTurn(copy, '继续');
    expect(runner.activeSession(session.id)).toBe(copy);
    expect(runner.wasSuperseded(session)).toBe(true);
    runner.steer({ ...copy, pendingSteer: [] }, '仍写回当前轮');
    expect(copy.pendingSteer).toEqual(['仍写回当前轮']);
    pending[0]?.(conclusion('先下的结论'));
    await first;
    await waitUntil(() => pending.length >= 2);
    pending[1]?.(conclusion('对端没有监听'));
    await waitUntil(() => pending.length >= 3);
    pending[2]?.(conclusion('对端没有监听'));
    await second;
    expect(copy.messages.some(message => message.content === '仍写回当前轮')).toBe(true);
    expect(copy.conclusion?.rootCauseTitle).toBe('对端没有监听');
    expect(runner.activeSession(session.id)).toBeNull();
  });

  test('超过 60 秒的现场快照不进入会话，导入报告仍保留', () => {
    const storage = new MemoryReportStorage();
    const memory = new DiagnosticMemoryManager(storage);
    const bridge: { current: ToolSessionView } = { current: { plan: [] } };
    const runner = new DiagnosticAgentRunner({
      registry: createDiagnosticTools({
        gateway: emptyGateway(storage),
        reports: new ReportRepository(storage),
        baselines: memory,
        notes: memory,
        session: () => bridge.current,
      }),
      llm: new UnifiedLlmClient(new ScriptedLlmTransport(() => [])),
      memory,
      routing: { primaryProfile: openAiProfile() },
      sessionBridge: bridge,
      isOnline: () => true,
      requestApproval: async () => [],
    });
    const stale = runner.createSession({
      title: '旧快照',
      baselineFacts: facts(true),
      baselineSummary: '两分钟前',
      baselineCapturedAtMs: baselineCapturedAtMsFor({
        hasFacts: true,
        createdAtIso: new Date(Date.now() - 120_000).toISOString(),
        imported: false,
      }),
    });
    expect(stale.baselineFacts).toBeUndefined();
    const imported = runner.createSession({
      title: '导入',
      baselineFacts: facts(true),
      baselineSummary: '导入报告 样本 / HEALTHY',
      baselineCapturedAtMs: baselineCapturedAtMsFor({ hasFacts: true, createdAtIso: '2020-01-01T00:00:00.000Z', imported: true }),
    });
    expect(imported.baselineFacts?.network.isConnected).toBe(true);
  });
});

/**
 * @brief 按回合脚本决定模型输出。
 * @param readBody 读取请求正文。
 * @returns 传输脚本。
 */
function scriptFor(_request: LlmStreamRequest, index: number) {
    if (index === 0) {
      return openAiSse([
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  { index: 0, id: 'dns_1', function: { name: 'resolve_dns', arguments: '{"hosts":["example.com"]}' } },
                  { index: 1, id: 'http_1', function: { name: 'probe_http_timing', arguments: '{"urls":["https://example.com"]}' } },
                ],
              },
            },
          ],
        },
        '[DONE]',
      ]);
    }
    if (index === 1) {
      return openAiSse([
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  { index: 0, id: 'tcp_1', function: { name: 'probe_tcp_connectivity', arguments: '{"targets":[{"host":"192.168.1.1","port":443,"sampleCount":1}]}' } },
                ],
              },
            },
          ],
        },
        '[DONE]',
      ]);
    }
    if (index >= 2 && index <= 4) {
      return openAiSse([
        {
          choices: [
            {
              delta: {
                tool_calls: [
                  { index: 0, id: `dns_${index}`, function: { name: 'resolve_dns', arguments: '{"hosts":["repeat.example"]}' } },
                ],
              },
            },
          ],
        },
        '[DONE]',
      ]);
    }
    return openAiSse([
      {
        choices: [
          {
            delta: {
              content: '```json\n{"rootCauseTitle":"对端没有监听","confidence":"HIGH","summary":"公网探测失败可复现","verifiedEvidenceIds":[],"remediations":[{"step":"改查服务端口","scope":"SERVER_SIDE"}]}\n```',
            },
          },
        ],
      },
      '[DONE]',
    ]);
}

/**
 * @brief 构造只含注册表的工具环境。
 * @returns 注册表。
 */
function buildTools() {
  const storage = new MemoryReportStorage();
  const memory = new DiagnosticMemoryManager(storage);
  const bridge: { current: ToolSessionView } = { current: { plan: [] } };
  return {
    registry: createDiagnosticTools({
      gateway: emptyGateway(storage),
      reports: new ReportRepository(storage),
      baselines: memory,
      notes: memory,
      session: () => bridge.current,
    }),
  };
}

/**
 * @brief 最小空网关。
 * @param storage 存储。
 * @returns 网关。
 */
function emptyGateway(storage: MemoryReportStorage) {
  const raw = rawDevice(true);
  return {
    storage,
    inspector: {
      getDeviceInfo: async () => raw.device,
      getEnvironmentInfo: async () => raw.environment,
      getNetworkState: async () => raw.network,
      probeHttp: async () => [],
    },
    netProbe: {
      resolveDns: async () => [],
      probeTcpBatch: async () => [],
    },
    llm: {} as never,
  };
}

/**
 * @brief 空白会话，仅供组装器测试。
 * @returns 会话。
 */
function blankSession() {
  return {
    id: 'ses_test',
    title: '测试',
    phase: 'IDLE' as const,
    messages: [] as AgentMessage[],
    artifacts: {},
    plan: [],
    grants: [],
    pendingSteer: [],
    pendingApprovals: [],
    usage: { inputTokens: 0, outputTokens: 0 },
    iteration: 0,
    interrupted: false,
    createdAtIso: '2026-12-04T00:00:00.000Z',
    updatedAtIso: '2026-12-04T00:00:00.000Z',
  };
}

/**
 * @brief 短暂等待，让并发探针重叠。
 * @param ms 毫秒。
 */
function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * @brief 等到条件成立。用于脚本传输把请求挂起之后。
 * @param predicate 条件。
 */
async function waitUntil(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (predicate()) {
      return;
    }
    await delay(0);
  }
  throw new Error('条件未在预期内成立');
}
