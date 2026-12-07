/**
 * @file __tests__/services/perfRing.test.ts
 * @brief 性能环容量、查询串裁剪和导出脱敏。
 */

import { PerfRing } from '../../src/services/native/perfRing';

describe('PerfRing', () => {
  test('超过容量时丢掉最旧的记录，并去掉查询串', async () => {
    const ring = new PerfRing(2, 60_000);
    const writes: string[] = [];
    ring.attachWriter(async json => {
      writes.push(json);
    });
    ring.record({ name: 'bridge.llm.start?token=secret', durationMs: 1, ok: true, errorCode: null, at: 't1' });
    ring.record({ name: 'tool.batch', durationMs: 2, ok: true, errorCode: null, at: 't2' });
    ring.record({ name: 'js.hitch', durationMs: 80, ok: true, errorCode: null, at: 't3' });
    expect(ring.snapshot().map(span => span.name)).toEqual(['tool.batch', 'js.hitch']);
    await ring.flush();
    expect(writes).toHaveLength(1);
    expect(writes[0]).not.toContain('token');
  });

  test('导出文本会脱敏私网地址，坏文档不会覆盖已有记录', () => {
    const ring = new PerfRing();
    ring.record({ name: 'probe 10.1.2.3', durationMs: 3, ok: false, errorCode: 'ERR_TIMEOUT', at: 't' });
    const exported = ring.exportJson();
    expect(exported).not.toContain('10.1.2.3');
    ring.record({ name: 'Authorization apiKey', durationMs: 1, ok: true, errorCode: null, at: 't2' });
    expect(ring.exportJson()).not.toContain('apiKey');
    expect(ring.exportJson()).not.toContain('Authorization');
    ring.hydrate('{');
    expect(ring.snapshot()).toHaveLength(2);
  });
});
