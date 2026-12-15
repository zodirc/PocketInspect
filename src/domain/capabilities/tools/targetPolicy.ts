/**
 * @file src/domain/capabilities/tools/targetPolicy.ts
 * @brief 探测目标的确定性门禁：环回阻断、内网审批、标准端口放行。
 */

import type { PolicyDecision } from '../../../types/agent';

/**
 * @brief 免审批的诊断端口。
 */
export const STANDARD_PORTS = new Set([53, 80, 443, 8080, 8443]);

/**
 * @brief 单类工具允许的最大目标数。
 */
export const TARGET_LIMITS = {
  dns: 5,
  tcp: 6,
  http: 4,
} as const;

/**
 * @brief 判断 IPv4 是否属于网段。
 * @param address IPv4 文本。
 * @param network 网络地址。
 * @param prefix 前缀长度。
 * @returns 是否命中。
 */
function ipv4InCidr(address: string, network: string, prefix: number): boolean {
  const ip = ipv4ToInt(address);
  const base = ipv4ToInt(network);
  if (ip === null || base === null) {
    return false;
  }
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ip & mask) === (base & mask);
}

/**
 * @brief 解析 IPv4 为整数。
 * @param address 地址文本。
 * @returns 整数或空。
 */
function ipv4ToInt(address: string): number | null {
  const parts = address.split('.');
  if (parts.length !== 4) {
    return null;
  }
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const octet = Number(part);
    if (octet > 255) {
      return null;
    }
    value = (value << 8) + octet;
  }
  return value >>> 0;
}

/**
 * @brief 判断主机是否为回环地址。
 * @param host 主机名或地址。
 * @returns 是否应硬拒绝。
 */
export function isLoopbackHost(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (normalized === 'localhost' || normalized === '::1' || normalized === '0.0.0.0') {
    return true;
  }
  return ipv4InCidr(normalized, '127.0.0.0', 8);
}

/**
 * @brief 判断主机是否为链路本地或云元数据地址。
 * @param host 主机名或地址。
 * @returns 是否应硬拒绝。
 */
export function isLinkLocalOrMetadata(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (normalized.startsWith('fe80:')) {
    return true;
  }
  return ipv4InCidr(normalized, '169.254.0.0', 16);
}

/**
 * @brief 判断主机是否位于需审批的私网或本地域名。
 * @param host 主机名或地址。
 * @returns 是否需要用户确认。
 */
export function isPrivateTarget(host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (normalized.endsWith('.local') || normalized.endsWith('.lan')) {
    return true;
  }
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) {
    return true;
  }
  return (
    ipv4InCidr(normalized, '10.0.0.0', 8) ||
    ipv4InCidr(normalized, '172.16.0.0', 12) ||
    ipv4InCidr(normalized, '192.168.0.0', 16)
  );
}

/**
 * @brief 从 URL 取出协议与主机。
 * @param url 待探测 URL。
 * @returns 协议与主机；无法解析时为空。
 */
export function parseHttpTarget(url: string): { protocol: string; host: string; port: number } | null {
  const match = /^(https?):\/\/([^/?#]+)([^?#]*)?/i.exec(url.trim());
  if (!match) {
    return null;
  }
  const protocol = match[1].toLowerCase();
  const hostPort = match[2];
  if (hostPort.startsWith('[')) {
    const end = hostPort.indexOf(']');
    const host = end > 0 ? hostPort.slice(1, end) : hostPort;
    const portText = end > 0 ? hostPort.slice(end + 1) : '';
    const port = portText.startsWith(':') ? Number(portText.slice(1)) : protocol === 'https' ? 443 : 80;
    return { protocol, host, port };
  }
  const [host, portText] = hostPort.split(':');
  const port = portText ? Number(portText) : protocol === 'https' ? 443 : 80;
  return { protocol, host, port };
}

/**
 * @brief 评估一个主机（及可选端口）的门禁。
 * @param host 主机。
 * @param port 端口，缺省不检查非常规端口。
 * @param grants 本会话已授予的范围。
 * @param count 本批目标数量。
 * @param limit 数量上限。
 * @returns 门禁决策。
 */
export function evaluateHostPolicy(
  host: string,
  port: number | undefined,
  grants: ReadonlySet<string>,
  count: number,
  limit: number,
): PolicyDecision {
  if (count < 1 || count > limit) {
    return { policy: 'DENY', reason: `单次目标数量必须在 1 到 ${limit} 之间` };
  }
  if (isLoopbackHost(host)) {
    return { policy: 'DENY', reason: `禁止探测回环地址 ${host}` };
  }
  if (isLinkLocalOrMetadata(host)) {
    return { policy: 'DENY', reason: `禁止探测链路本地或元数据地址 ${host}` };
  }
  if (isPrivateTarget(host) && !grants.has('lan')) {
    return {
      policy: 'ASK_USER',
      grantScopeKey: 'lan',
      reason: `即将向私网或本地域名 ${host}${port ? `:${port}` : ''} 发起探测`,
    };
  }
  if (port !== undefined && !STANDARD_PORTS.has(port) && !grants.has(`port:${port}`)) {
    return {
      policy: 'ASK_USER',
      grantScopeKey: `port:${port}`,
      reason: `端口 ${port} 不在标准诊断白名单，需要确认后才能探测 ${host}`,
    };
  }
  return { policy: 'ALLOW' };
}

/**
 * @brief 合并多条决策，DENY 优先于 ASK_USER。
 * @param decisions 决策列表。
 * @returns 最严格的一条。
 */
export function strictestDecision(decisions: PolicyDecision[]): PolicyDecision {
  const deny = decisions.find(item => item.policy === 'DENY');
  if (deny) {
    return deny;
  }
  const ask = decisions.find(item => item.policy === 'ASK_USER');
  if (ask) {
    return ask;
  }
  return { policy: 'ALLOW' };
}
