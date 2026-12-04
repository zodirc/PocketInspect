/**
 * @file src/domain/llm/Utf8StreamDecoder.ts
 * @brief 跨分片重组 UTF-8，避免把多字节中文切成替换字符。
 */

/**
 * @brief 增量 UTF-8 解码器，保留尾部不完整字节。
 */
export class Utf8StreamDecoder {
  private pending: number[] = [];

  /**
   * @brief 写入新到达的字节并返回已完成的文本。
   * @param bytes 新字节。
   * @returns 可安全展示的文本。
   */
  push(bytes: Uint8Array): string {
    const all = this.pending.concat(Array.from(bytes));
    const complete = completeLength(all);
    this.pending = all.slice(complete);
    return decode(all.slice(0, complete));
  }

  /**
   * @brief 结束流时丢弃无法组成字符的残余字节。
   * @returns 残余可解码文本。
   */
  flush(): string {
    if (this.pending.length === 0) {
      return '';
    }
    const text = decode(this.pending);
    this.pending = [];
    return text;
  }
}

/**
 * @brief 计算末尾不完整序列之前的长度。
 * @param bytes 字节。
 * @returns 完整前缀长度。
 */
function completeLength(bytes: number[]): number {
  let index = bytes.length - 1;
  let continuation = 0;
  while (index >= 0 && (bytes[index] & 0xc0) === 0x80 && continuation < 3) {
    index -= 1;
    continuation += 1;
  }
  if (index < 0) {
    return 0;
  }
  const lead = bytes[index];
  let need = 1;
  if ((lead & 0x80) === 0) {
    need = 1;
  } else if ((lead & 0xe0) === 0xc0) {
    need = 2;
  } else if ((lead & 0xf0) === 0xe0) {
    need = 3;
  } else if ((lead & 0xf8) === 0xf0) {
    need = 4;
  }
  if (bytes.length - index < need) {
    return index;
  }
  return bytes.length;
}

/**
 * @brief 解码完整 UTF-8 字节。
 * @param bytes 完整字节。
 * @returns 文本。
 */
function decode(bytes: number[]): string {
  if (bytes.length === 0) {
    return '';
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(Uint8Array.from(bytes));
}
