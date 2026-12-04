/**
 * @file src/domain/agent/privacy/PrivacySanitizer.ts
 * @brief 会话内一致的内网地址掩码，并剥离凭据参数与沙箱路径。
 */

/**
 * @brief 脱敏选项。
 */
export interface SanitizeOptions {
  selfAddresses?: readonly string[];
  gatewayAddresses?: readonly string[];
}

interface HostAlias {
  token: string;
  tag: 'LAN_SELF' | 'LAN_GW' | 'LAN_HOST';
}

/**
 * @brief 出站前的隐私脱敏器。同一输入在一次会话中映射到稳定伪名。
 */
export class PrivacySanitizer {
  private readonly subnetTokens = new Map<string, string>();
  private readonly hostAliases = new Map<string, HostAlias>();
  private subnetSeq = 0;
  private selfSeq = 0;
  private gwSeq = 0;
  private hostSeq = 0;

  /**
   * @brief 脱敏任意文本，保留同一子网的前缀关系。
   * @param text 原始文本。
   * @param options 本机地址与网关地址。
   * @returns 脱敏文本。
   */
  sanitize(text: string, options: SanitizeOptions = {}): string {
    const withoutSecrets = stripSecrets(stripSandboxPaths(text));
    return withoutSecrets.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, ip => this.maskIpv4(ip, options));
  }

  /**
   * @brief 用会话映射把伪名还原为原始地址，供本机界面展示。
   * @param text 脱敏文本。
   * @returns 还原后的文本。
   */
  restore(text: string): string {
    let output = text;
    for (const [ip, alias] of this.hostAliases) {
      output = output.split(alias.token).join(ip);
    }
    return output;
  }

  /**
   * @brief 为单个 IPv4 分配稳定伪名。公网地址保持原样。
   * @param ip 地址。
   * @param options 角色提示。
   * @returns 伪名或原地址。
   */
  maskIpv4(ip: string, options: SanitizeOptions = {}): string {
    if (!isPrivateIpv4(ip)) {
      return ip;
    }
    const existing = this.hostAliases.get(ip);
    if (existing) {
      return existing.token;
    }
    const role = classifyRole(ip, options);
    const tag = role === 'self' ? 'LAN_SELF' : role === 'gw' ? 'LAN_GW' : 'LAN_HOST';
    const prefix = role === 'self' ? 'H' : role === 'gw' ? 'G' : 'L';
    const seq = role === 'self' ? ++this.selfSeq : role === 'gw' ? ++this.gwSeq : ++this.hostSeq;
    const subnet = this.subnetToken(ip);
    const token = `${subnet}.${prefix}${seq} [${tag}]`;
    this.hostAliases.set(ip, { token, tag });
    return token;
  }

  /**
   * @brief 为 /24 分配稳定的子网记号，使同网段共享前缀。
   * @param ip 私网地址。
   * @returns 形如 192.168.x 的前缀。
   */
  private subnetToken(ip: string): string {
    const [a, b, c] = ip.split('.');
    const key = `${a}.${b}.${c}`;
    const cached = this.subnetTokens.get(key);
    if (cached) {
      return cached;
    }
    const mark = subnetMark(this.subnetSeq);
    this.subnetSeq += 1;
    const prefix = a === '192' && b === '168' ? `192.168.${mark}` : a === '10' ? `10.${mark}` : `172.${mark}`;
    this.subnetTokens.set(key, prefix);
    return prefix;
  }
}

/**
 * @brief 判断 IPv4 是否为 RFC1918 地址。
 * @param ip 地址。
 * @returns 是否为私网地址。
 */
export function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 10) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  return a === 172 && b >= 16 && b <= 31;
}

/**
 * @brief 去掉查询串中的凭据参数。
 * @param text 原始文本。
 * @returns 清洗后的文本。
 */
export function stripSecrets(text: string): string {
  return text.replace(/([?&](?:token|key|password|api_key|access_token|secret)=)[^&\s]*/gi, '$1[REDACTED]');
}

/**
 * @brief 去掉沙箱绝对路径前缀。
 * @param text 原始文本。
 * @returns 清洗后的文本。
 */
export function stripSandboxPaths(text: string): string {
  return text
    .replace(/\/data\/user\/\d+\/[^/\s]+\/(?:files|cache)/g, '[SANDBOX]')
    .replace(/\/var\/mobile\/Containers\/Data\/Application\/[A-Fa-f0-9-]+/g, '[SANDBOX]');
}

/**
 * @brief 判断地址角色。
 * @param ip 地址。
 * @param options 本机与网关提示。
 * @returns 角色。
 */
function classifyRole(ip: string, options: SanitizeOptions): 'self' | 'gw' | 'host' {
  if (options.selfAddresses?.includes(ip)) {
    return 'self';
  }
  if (options.gatewayAddresses?.includes(ip)) {
    return 'gw';
  }
  const last = Number(ip.split('.')[3]);
  if (last === 1 || last === 254) {
    return 'gw';
  }
  return 'host';
}

/**
 * @brief 生成子网记号，第一段为 x，其后为 y、z、s2...
 * @param index 序号。
 * @returns 记号。
 */
function subnetMark(index: number): string {
  if (index === 0) {
    return 'x';
  }
  if (index === 1) {
    return 'y';
  }
  if (index === 2) {
    return 'z';
  }
  return `s${index}`;
}
