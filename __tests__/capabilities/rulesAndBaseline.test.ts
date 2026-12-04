/**
 * @file __tests__/capabilities/rulesAndBaseline.test.ts
 * @brief 规则引擎、SKIP 传播与离线巡检。
 */

import { BaselineOrchestrator } from '../../src/domain/capabilities/BaselineOrchestrator';
import { evaluateRules } from '../../src/domain/capabilities/rules/RuleEvaluator';
import { loadBuiltinRules } from '../../src/domain/capabilities/rules/loadBuiltinRules';
import { ReportRepository } from '../../src/domain/capabilities/report/ReportRepository';
import { MemoryReportStorage } from '../../src/services/native/memoryStorage';
import { facts, rawDevice } from '../helpers/fixtures';

describe('规则引擎与离线巡检', () => {
  /**
   * @brief 低存储应失败，iOS 专属缺口在 Android 上跳过。
   */
  test('健康分会忽略 SKIP，严重失败拉低总体状态', () => {
    const sample = facts(true);
    sample.device.availableStorageBytes = 1000;
    sample.device.platform = 'ios';
    sample.device.securityPatch = { status: 'UNSUPPORTED_BY_OS', value: null };
    sample.environment.isDevModeEnabled = { status: 'UNSUPPORTED_BY_OS', value: null };
    const evaluation = evaluateRules(loadBuiltinRules(), { ...sample, probes: { http: [] } });
    const storage = evaluation.results.find(item => item.ruleId === 'device.storage.critical');
    const patch = evaluation.results.find(item => item.ruleId === 'device.security.patch');
    const dev = evaluation.results.find(item => item.ruleId === 'env.devmode');
    expect(storage?.status).toBe('FAIL');
    expect(patch?.status).toBe('SKIP');
    expect(patch?.reason).toBe('UNSUPPORTED_BY_OS');
    expect(dev?.reason).toBe('UNSUPPORTED_BY_OS');
    expect(evaluation.overallStatus).toBe('CRITICAL');
    expect(evaluation.score).toBeLessThan(100);
  });

  /**
   * @brief 断网时跳过需要在线的 TLS 规则。
   */
  test('离线时 requiresOnline 规则标记 OFFLINE', () => {
    const evaluation = evaluateRules(loadBuiltinRules(), { ...facts(false), probes: { http: [] } });
    const tls = evaluation.results.find(item => item.ruleId === 'net.http.tls.slow');
    const offline = evaluation.results.find(item => item.ruleId === 'net.offline');
    expect(tls?.status).toBe('SKIP');
    expect(tls?.reason).toBe('OFFLINE');
    expect(offline?.status).toBe('FAIL');
  });

  /**
   * @brief 飞行模式下仍能在时限内产出报告。
   */
  test('断网巡检不调用主动探测并归档报告', async () => {
    const storage = new MemoryReportStorage();
    const calls = { dns: 0, tcp: 0, http: 0 };
    const raw = rawDevice(false);
    const gateway = {
      inspector: {
        getDeviceInfo: async () => raw.device,
        getEnvironmentInfo: async () => raw.environment,
        getNetworkState: async () => raw.network,
        probeHttp: async () => {
          calls.http += 1;
          return [];
        },
      },
      netProbe: {
        resolveDns: async () => {
          calls.dns += 1;
          return [];
        },
        probeTcpBatch: async () => {
          calls.tcp += 1;
          return [];
        },
      },
      storage,
      llm: {} as never,
    };
    const report = await new BaselineOrchestrator(gateway).run({
      repository: new ReportRepository(storage),
      deadlineMs: 2800,
    });
    expect(report.summary.overallStatus).toBe('CRITICAL');
    expect(calls).toEqual({ dns: 0, tcp: 0, http: 0 });
    expect(report.durationMs).toBeLessThan(3000);
    expect(await storage.getReportIndex()).toHaveLength(1);
    expect(report.collectionErrors.some(error => error.code === 'ERR_OFFLINE')).toBe(true);
  });
});
