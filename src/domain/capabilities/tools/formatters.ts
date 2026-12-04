/**
 * @file src/domain/capabilities/tools/formatters.ts
 * @brief 把探针结果压成模型可读的短文本，并保留归档行。
 */

import type { DnsProbeItem, HttpProbeItem, TcpProbeItem } from '../../../types/report';

/**
 * @brief 压缩 DNS 结果。
 * @param items 解析结果。
 * @returns 紧凑文本。
 */
export function compactDns(items: readonly DnsProbeItem[]): string {
  return items
    .map(item =>
      item.success
        ? `${item.host} ${item.durationMs}ms -> ${item.addresses.join(',') || '-'}${bogonHint(item.addresses)}`
        : `${item.host} FAIL ${item.errorCode ?? 'ERR_DNS_FAIL'}`,
    )
    .join('\n');
}

/**
 * @brief 压缩 TCP 结果。
 * @param items 探测结果。
 * @returns 紧凑文本。
 */
export function compactTcp(items: readonly TcpProbeItem[]): string {
  return items
    .map(
      item =>
        `${item.host}:${item.port} reachable=${item.reachable} rtt=${item.rttMinMs}/${item.rttAvgMs}/${item.rttMaxMs}ms loss=${item.packetLossRate}${
          item.errorCode ? ` ${item.errorCode}` : ''
        }`,
    )
    .join('\n');
}

/**
 * @brief 压缩 HTTP 计时。
 * @param items 探测结果。
 * @returns 紧凑文本。
 */
export function compactHttp(items: readonly HttpProbeItem[]): string {
  return items
    .map(item =>
      item.reachable
        ? `${item.url} status=${item.statusCode} ${item.protocol ?? '-'} ${item.tlsVersion ?? '-'} total=${item.totalDurationMs}ms (DNS:${item.dnsDurationMs}, TCP:${item.tcpDurationMs}, TLS:${item.tlsDurationMs}, TTFB:${item.ttfbDurationMs})`
        : `${item.url} FAIL ${item.errorCode ?? 'ERR_TIMEOUT'}`,
    )
    .join('\n');
}

/**
 * @brief 生成单行归档摘要。
 * @param toolName 工具名。
 * @param body 紧凑正文。
 * @returns 归档行。
 */
export function archiveLine(toolName: string, body: string): string {
  const flat = body.replace(/\s+/g, ' ').slice(0, 280);
  return `[已归档证据] ${toolName}: ${flat}`;
}

/**
 * @brief 提示解析结果中的保留地址。
 * @param addresses 地址列表。
 * @returns 提示片段。
 */
function bogonHint(addresses: readonly string[]): string {
  const bogon = addresses.filter(
    address =>
      address.startsWith('10.') ||
      address.startsWith('192.168.') ||
      address.startsWith('127.') ||
      address.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(address),
  );
  return bogon.length > 0 ? ` bogon=${bogon.join(',')}` : '';
}
