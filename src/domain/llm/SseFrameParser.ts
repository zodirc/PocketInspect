/**
 * @file src/domain/llm/SseFrameParser.ts
 * @brief 按空行切分 SSE 事件，未完成的行留在缓冲中。
 */

/**
 * @brief 一个 SSE 事件帧。
 */
export interface SseEvent {
  event: string;
  data: string;
  id?: string;
}

/**
 * @brief 标准 SSE 帧解析器。
 */
export class SseFrameParser {
  private buffer = '';

  /**
   * @brief 写入一块文本，返回已经收齐的事件。
   * @param chunk UTF-8 解码后的文本块。
   * @returns 事件列表。
   */
  push(chunk: string): SseEvent[] {
    this.buffer += chunk.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const events: SseEvent[] = [];
    let splitAt = this.buffer.indexOf('\n\n');
    while (splitAt !== -1) {
      const raw = this.buffer.slice(0, splitAt);
      this.buffer = this.buffer.slice(splitAt + 2);
      const event = parseBlock(raw);
      if (event) {
        events.push(event);
      }
      splitAt = this.buffer.indexOf('\n\n');
    }
    return events;
  }

  /**
   * @brief 流结束时尝试解析残余缓冲。
   * @returns 最后的事件。
   */
  flush(): SseEvent[] {
    if (this.buffer.trim().length === 0) {
      this.buffer = '';
      return [];
    }
    const event = parseBlock(this.buffer);
    this.buffer = '';
    return event ? [event] : [];
  }
}

/**
 * @brief 解析一个以空行结尾的事件块。
 * @param raw 事件原文。
 * @returns 事件；注释块返回空。
 */
function parseBlock(raw: string): SseEvent | null {
  let event = 'message';
  const data: string[] = [];
  let id: string | undefined;
  for (const line of raw.split('\n')) {
    if (line.length === 0 || line.startsWith(':')) {
      continue;
    }
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) {
      value = value.slice(1);
    }
    if (field === 'event') {
      event = value;
    } else if (field === 'data') {
      data.push(value);
    } else if (field === 'id') {
      id = value;
    }
  }
  if (data.length === 0 && event === 'message') {
    return null;
  }
  return { event, data: data.join('\n'), id };
}
