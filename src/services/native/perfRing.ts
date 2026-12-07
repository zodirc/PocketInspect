/**
 * @file src/services/native/perfRing.ts
 * @brief 本机性能环。只保留最近 200 条，写盘走防抖，且不计量存储调用本身。
 */

import { PrivacySanitizer } from '../../domain/agent/privacy/PrivacySanitizer';

/**
 * @brief 一次耗时记录。名称里不放查询串或密钥。
 */
export interface PerfSpan {
  name: string;
  durationMs: number;
  ok: boolean;
  errorCode: string | null;
  at: string;
}

/**
 * @brief 把环写进沙箱的函数。调用方必须使用未计时的存储端口。
 */
export type PerfRingWriter = (json: string) => Promise<void>;

/**
 * @brief 固定容量的性能环。
 */
export class PerfRing {
  private spans: PerfSpan[] = [];
  private writer: PerfRingWriter | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private writing = false;

  /**
   * @brief 创建环。
   * @param cap 最大条数。
   * @param debounceMs 写盘防抖。
   */
  constructor(
    private readonly cap = 200,
    private readonly debounceMs = 500,
  ) {}

  /**
   * @brief 绑定写盘函数。未绑定时记录只留在内存。
   * @param writer 写盘函数。
   */
  attachWriter(writer: PerfRingWriter): void {
    this.writer = writer;
  }

  /**
   * @brief 用磁盘上的 JSON 恢复。坏文档会被忽略。
   * @param raw 文档正文。
   */
  hydrate(raw: string | null): void {
    if (!raw) {
      return;
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) {
        return;
      }
      this.spans = parsed.filter(isPerfSpan).slice(-this.cap);
    } catch {
      return;
    }
  }

  /**
   * @brief 追加一条记录并安排防抖写盘。
   * @param span 耗时记录。
   */
  record(span: PerfSpan): void {
    this.spans.push(clipSpan(span));
    if (this.spans.length > this.cap) {
      this.spans.splice(0, this.spans.length - this.cap);
    }
    this.schedule();
  }

  /**
   * @brief 返回当前内存副本，供设置页展示。
   * @returns 记录副本。
   */
  snapshot(): PerfSpan[] {
    return this.spans.map(span => ({ ...span }));
  }

  /**
   * @brief 导出给分享或复制的文本。名称和错误码先过脱敏器。
   * @returns 脱敏后的 JSON。
   */
  exportJson(): string {
    const sanitizer = new PrivacySanitizer();
    return JSON.stringify(
      this.spans.map(span => ({
        ...span,
        name: redactExport(sanitizer.sanitize(span.name)),
        errorCode: span.errorCode ? redactExport(sanitizer.sanitize(span.errorCode)) : null,
      })),
    );
  }

  /**
   * @brief 立刻写盘。写盘失败被吞掉，避免记录器再记一条存储耗时。
   */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.writer || this.writing) {
      return;
    }
    this.writing = true;
    try {
      await this.writer(JSON.stringify(this.spans));
    } catch {
      return;
    } finally {
      this.writing = false;
    }
  }

  /**
   * @brief 防抖安排下一次写盘。
   */
  private schedule(): void {
    if (!this.writer || this.timer) {
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.debounceMs);
  }
}

/**
 * @brief 给异步调用记一条耗时。失败时带上错误码。
 * @param ring 目标环。
 * @param name 跨度名称。
 * @param run 被计时的调用。
 * @returns 调用结果。
 */
export async function timeSpan<T>(ring: PerfRing, name: string, run: () => Promise<T>): Promise<T> {
  const started = Date.now();
  try {
    const value = await run();
    ring.record({ name, durationMs: Date.now() - started, ok: true, errorCode: null, at: new Date().toISOString() });
    return value;
  } catch (error) {
    ring.record({
      name,
      durationMs: Date.now() - started,
      ok: false,
      errorCode: codeOf(error),
      at: new Date().toISOString(),
    });
    throw error;
  }
}

/**
 * @brief 进程内共享的性能环。存储写盘不走它。
 */
export const perfRing = new PerfRing();

/**
 * @brief 去掉查询串并限制名称长度。
 * @param span 原始记录。
 * @returns 可落盘的记录。
 */
function clipSpan(span: PerfSpan): PerfSpan {
  return {
    name: span.name.split('?')[0].slice(0, 80),
    durationMs: span.durationMs,
    ok: span.ok,
    errorCode: span.errorCode,
    at: span.at,
  };
}

/**
 * @brief 判断磁盘上的一项是否是性能记录。
 * @param value 任意 JSON 值。
 * @returns 是否为记录。
 */
function isPerfSpan(value: unknown): value is PerfSpan {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const span = value as Partial<PerfSpan>;
  return typeof span.name === 'string' && typeof span.durationMs === 'number' && typeof span.ok === 'boolean' && typeof span.at === 'string';
}

/**
 * @brief 从异常上取错误码。
 * @param error 捕获到的异常。
 * @returns 错误码。
 */
/**
 * @brief 导出时去掉凭据字段名。脱敏器只处理地址和查询串，这里补上环里不该出现的头名。
 * @param text 已脱敏文本。
 * @returns 去掉 apiKey 与 Authorization 的文本。
 */
function redactExport(text: string): string {
  return text.replace(/apiKey/gi, '[REDACTED]').replace(/Authorization/gi, '[REDACTED]');
}

function codeOf(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
    return error.code;
  }
  return 'ERR_UNKNOWN';
}
