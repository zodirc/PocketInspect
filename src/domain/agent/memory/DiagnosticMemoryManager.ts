/**
 * @file src/domain/agent/memory/DiagnosticMemoryManager.ts
 * @brief 会话证据、滚动健康基线与设备备忘的三层本地记忆。
 */

import type { ReportStoragePort } from '../../../services/native/ports';
import type { DiagnosticSession } from '../../../types/agent';
import type { DiagnosticReportV2 } from '../../../types/report';
import type { NetworkSnapshot } from '../../../types/snapshot';
import { createId, nowIso } from '../../../utils/ids';
import type { BaselineProfile, BaselineStore, DeviceNote, DeviceNoteStore } from '../../capabilities/tools/toolDeps';

/**
 * @brief 基线文档结构。
 */
interface BaselineDocument {
  profiles: Record<string, BaselineProfile>;
}

/**
 * @brief 备忘文档结构。
 */
interface NotesDocument {
  notes: DeviceNote[];
}

const EMPTY_NOTES: NotesDocument = { notes: [] };
const EMA_PREV = 0.8;
const EMA_NEXT = 0.2;
const MAX_NOTES = 30;
const MAX_SESSIONS = 50;

/**
 * @brief 管理三层记忆，并实现工具所需的基线与备忘端口。
 */
export class DiagnosticMemoryManager implements BaselineStore, DeviceNoteStore {
  /**
   * @brief 创建记忆管理器。
   * @param storage 沙箱存储。
   */
  constructor(private readonly storage: ReportStoragePort) {}

  /**
   * @brief 由网络路径生成画像键。
   * @param network 网络快照。
   * @returns 画像键。
   */
  profileKey(network: NetworkSnapshot): string {
    const vpn = network.isVpnActive.value === true;
    const suffix = vpn ? 'VPN' : network.isProxyConfigured ? 'PROXY' : 'DIRECT';
    const type = network.connectionType || 'UNKNOWN';
    return `${type}_${suffix}`;
  }

  /**
   * @brief 读取某个画像的基线。
   * @param profileKey 画像键。
   * @returns 基线或空。
   */
  async read(profileKey: string): Promise<BaselineProfile | null> {
    const doc = await this.readBaselines();
    return doc.profiles[profileKey] ?? null;
  }

  /**
   * @brief 生成注入首轮上下文的三行基线摘要。
   * @param network 当前网络。
   * @returns 摘要文本。
   */
  async summaryLine(network: NetworkSnapshot): Promise<string> {
    const key = this.profileKey(network);
    const profile = await this.read(key);
    if (!profile) {
      return `基线 ${key}：尚无健康样本`;
    }
    return [
      `基线 ${key} 样本 ${profile.sampleCount}`,
      `DNS ${Math.round(profile.dnsMs)} ms / TCP ${Math.round(profile.tcpMs)} ms / TLS ${Math.round(profile.tlsMs)} ms`,
      `可用存储水位 ${profile.availableStorageBytes} 字节`,
    ].join('\n');
  }

  /**
   * @brief 用健康报告更新指数滑动平均基线。
   * @param report 健康报告。
   */
  async recordHealthy(report: DiagnosticReportV2): Promise<void> {
    if (report.summary.overallStatus !== 'HEALTHY') {
      return;
    }
    const key = this.profileKey(report.facts.network);
    const doc = await this.readBaselines();
    const previous = doc.profiles[key];
    const dns = average(report.probes.dns.map(item => item.durationMs));
    const tcp = average(report.probes.tcp.filter(item => item.reachable).map(item => item.rttAvgMs));
    const tls = average(report.probes.http.filter(item => item.reachable).map(item => item.tlsDurationMs));
    const storageBytes = report.facts.device.availableStorageBytes;
    doc.profiles[key] = {
      sampleCount: (previous?.sampleCount ?? 0) + 1,
      dnsMs: ema(previous?.dnsMs, dns),
      tcpMs: ema(previous?.tcpMs, tcp),
      tlsMs: ema(previous?.tlsMs, tls),
      availableStorageBytes: ema(previous?.availableStorageBytes, storageBytes),
    };
    await this.storage.writeJsonDocument('memory', 'baselines.json', JSON.stringify(doc));
  }

  /**
   * @brief 列出设备备忘。
   * @returns 备忘列表。
   */
  async list(): Promise<DeviceNote[]> {
    const doc = await this.readNotes();
    return doc.notes;
  }

  /**
   * @brief 新增备忘。超过 30 条或 200 字时拒绝。
   * @param text 备忘正文。
   * @returns 新备忘。
   */
  async add(text: string): Promise<DeviceNote> {
    const trimmed = text.trim();
    if (trimmed.length === 0 || trimmed.length > 200) {
      throw new Error('备忘长度必须在 1 到 200 字之间');
    }
    const doc = await this.readNotes();
    if (doc.notes.length >= MAX_NOTES) {
      throw new Error('设备备忘已达 30 条上限');
    }
    const note: DeviceNote = { id: createId('note'), text: trimmed, createdAtIso: nowIso() };
    doc.notes.push(note);
    await this.storage.writeJsonDocument('memory', 'device_notes.json', JSON.stringify(doc));
    return note;
  }

  /**
   * @brief 删除一条备忘。
   * @param id 备忘标识。
   * @returns 是否删除成功。
   */
  async remove(id: string): Promise<boolean> {
    const doc = await this.readNotes();
    const next = doc.notes.filter(note => note.id !== id);
    const changed = next.length !== doc.notes.length;
    if (changed) {
      await this.storage.writeJsonDocument('memory', 'device_notes.json', JSON.stringify({ notes: next }));
    }
    return changed;
  }

  /**
   * @brief 清空备忘。
   */
  async clear(): Promise<void> {
    await this.storage.writeJsonDocument('memory', 'device_notes.json', JSON.stringify(EMPTY_NOTES));
  }

  /**
   * @brief 原子保存会话，并淘汰超出 50 条的旧会话。
   * @param session 会话。
   */
  async saveSession(session: DiagnosticSession): Promise<void> {
    await this.storage.writeJsonDocument('sessions', `${session.id}.json`, JSON.stringify(session));
    const keys = await this.storage.listDocumentKeys('sessions');
    if (keys.length <= MAX_SESSIONS) {
      return;
    }
    const loaded: Array<{ key: string; updated: string }> = [];
    for (const key of keys) {
      const raw = await this.storage.readJsonDocument('sessions', key);
      const updated = raw ? (readTopLevelString(raw, 'updatedAtIso') ?? '') : '';
      loaded.push({ key, updated });
    }
    loaded.sort((a, b) => a.updated.localeCompare(b.updated));
    const extra = loaded.length - MAX_SESSIONS;
    for (let index = 0; index < extra; index += 1) {
      await this.storage.deleteJsonDocument('sessions', loaded[index].key);
    }
  }

  /**
   * @brief 读取会话。
   * @param sessionId 会话标识。
   * @returns 会话或空。
   */
  async loadSession(sessionId: string): Promise<DiagnosticSession | null> {
    const raw = await this.storage.readJsonDocument('sessions', `${sessionId}.json`);
    return raw ? (JSON.parse(raw) as DiagnosticSession) : null;
  }

  /**
   * @brief 列出最近会话摘要。
   * @returns 按更新时间倒序的摘要。
   */
  async listSessions(): Promise<Array<{ id: string; title: string; phase: string; updatedAtIso: string; reportId?: string }>> {
    const keys = await this.storage.listDocumentKeys('sessions');
    const items = [];
    for (const key of keys) {
      const raw = await this.storage.readJsonDocument('sessions', key);
      if (!raw) {
        continue;
      }
      const summary = {
        id: readTopLevelString(raw, 'id'),
        title: readTopLevelString(raw, 'title'),
        phase: readTopLevelString(raw, 'phase'),
        updatedAtIso: readTopLevelString(raw, 'updatedAtIso'),
        reportId: readTopLevelString(raw, 'reportId'),
      };
      if (!summary.id || !summary.title || !summary.phase || !summary.updatedAtIso) {
        continue;
      }
      items.push({
        id: summary.id,
        title: summary.title,
        phase: summary.phase,
        updatedAtIso: summary.updatedAtIso,
        reportId: summary.reportId,
      });
    }
    return items.sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));
  }

  /**
   * @brief 读取基线文档。
   * @returns 基线文档。
   */
  private async readBaselines(): Promise<BaselineDocument> {
    const raw = await this.storage.readJsonDocument('memory', 'baselines.json');
    return raw ? (JSON.parse(raw) as BaselineDocument) : { profiles: {} };
  }

  /**
   * @brief 读取备忘文档。
   * @returns 备忘文档。
   */
  private async readNotes(): Promise<NotesDocument> {
    const raw = await this.storage.readJsonDocument('memory', 'device_notes.json');
    return raw ? (JSON.parse(raw) as NotesDocument) : { notes: [] };
  }
}

/**
 * @brief 指数滑动平均。没有历史值时直接采用新样本。
 * @param previous 历史值。
 * @param sample 新样本。
 * @returns 更新后的值。
 */
function ema(previous: number | undefined, sample: number): number {
  if (!Number.isFinite(sample)) {
    return previous ?? 0;
  }
  if (previous === undefined) {
    return sample;
  }
  return previous * EMA_PREV + sample * EMA_NEXT;
}

/**
 * @brief 求平均值。空数组返回 0。
 * @param values 数值。
 * @returns 平均值。
 */
function average(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/**
 * @brief 只读会话文档顶层的一个字符串字段，不展开消息和证据。
 * @param raw 会话 JSON。
 * @param key 顶层字段名。
 * @returns 字段文本。没有则为空。
 */
function readTopLevelString(raw: string, key: string): string | undefined {
  let depth = 0;
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];
    if (char === '"') {
      const token = readJsonString(raw, index);
      if (!token) {
        return undefined;
      }
      index = token.next - 1;
      if (depth === 1 && token.value === key) {
        let cursor = token.next;
        while (raw[cursor] === ' ' || raw[cursor] === '\n' || raw[cursor] === '\r' || raw[cursor] === '\t' || raw[cursor] === ':') {
          cursor += 1;
        }
        if (raw[cursor] !== '"') {
          return undefined;
        }
        return readJsonString(raw, cursor)?.value;
      }
      continue;
    }
    if (char === '{' || char === '[') {
      depth += 1;
    } else if (char === '}' || char === ']') {
      depth -= 1;
    }
  }
  return undefined;
}

/**
 * @brief 读取一个 JSON 字符串字面量。
 * @param raw 原文。
 * @param start 引号位置。
 * @returns 文本和下一个下标。
 */
function readJsonString(raw: string, start: number): { value: string; next: number } | null {
  if (raw[start] !== '"') {
    return null;
  }
  let value = '';
  for (let index = start + 1; index < raw.length; index += 1) {
    const char = raw[index];
    if (char === '\\') {
      const next = raw[index + 1];
      if (next === undefined) {
        return null;
      }
      value += next === 'n' ? '\n' : next === 't' ? '\t' : next;
      index += 1;
      continue;
    }
    if (char === '"') {
      return { value, next: index + 1 };
    }
    value += char;
  }
  return null;
}
