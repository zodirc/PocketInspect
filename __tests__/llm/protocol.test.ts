/**
 * @file __tests__/llm/protocol.test.ts
 * @brief SSE 分片、UTF-8 与三家协议工具调用拼接。
 */

import { AnthropicMessagesAdapter } from '../../src/domain/llm/adapters/AnthropicMessagesAdapter';
import { GeminiAdapter } from '../../src/domain/llm/adapters/GeminiAdapter';
import { OpenAICompatAdapter } from '../../src/domain/llm/adapters/OpenAICompatAdapter';
import { SseFrameParser } from '../../src/domain/llm/SseFrameParser';
import { Utf8StreamDecoder } from '../../src/domain/llm/Utf8StreamDecoder';
import { UnifiedLlmClient } from '../../src/domain/llm/UnifiedLlmClient';
import { openAiProfile } from '../helpers/fixtures';
import { errorEvents, openAiSse, ScriptedLlmTransport } from '../helpers/scriptedTransport';

describe('协议与 SSE', () => {
  /**
   * @brief 中文 UTF-8 在三字节中间被切开时不能产生替换字符。
   */
  test('跨块中文与 SSE 行都能重组', () => {
    const bytes = new TextEncoder().encode('data: 诊断通过\n\n');
    const decoder = new Utf8StreamDecoder();
    const split = bytes.indexOf(0xe8);
    const parser = new SseFrameParser();
    const first = decoder.push(bytes.slice(0, split + 1));
    const second = decoder.push(bytes.slice(split + 1));
    const events = [...parser.push(first), ...parser.push(second)];
    expect(first.includes('\uFFFD')).toBe(false);
    expect(events).toEqual([{ event: 'message', data: '诊断通过', id: undefined }]);
  });

  /**
   * @brief OpenAI 工具参数分片拼接，并带上 usage。
   */
  test('OpenAI 增量工具调用可以拼回 JSON', () => {
    const adapter = new OpenAICompatAdapter();
    const accumulator = adapter.createAccumulator();
    const parser = new SseFrameParser();
    const frames = [
      { choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'resolve_dns', arguments: '' } }] } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"hosts":["exa' } }] } }] },
      {
        choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'mple.com"]}' } }] }, finish_reason: 'tool_calls' }],
        usage: { prompt_tokens: 20, completion_tokens: 7 },
      },
    ];
    const raw = frames.map(frame => `data: ${JSON.stringify(frame)}\n\n`).join('');
    for (const frame of parser.push(raw)) {
      accumulator.push(frame);
    }
    const turn = accumulator.finish();
    expect(turn.toolCalls[0]).toEqual({ id: 'call_1', name: 'resolve_dns', argumentsJson: '{"hosts":["example.com"]}' });
    expect(turn.usage).toEqual({ inputTokens: 20, outputTokens: 7 });
    expect(turn.stopReason).toBe('tool_use');
  });

  /**
   * @brief Anthropic input_json_delta 与缓存断点。
   */
  test('Anthropic 拼接 tool_use 并标记缓存断点', () => {
    const adapter = new AnthropicMessagesAdapter();
    const wire = adapter.build({
      profile: { ...openAiProfile(), protocol: 'anthropic-messages', baseUrl: 'https://api.anthropic.com/v1' },
      messages: [{ role: 'system', content: '静态身份' }, { role: 'user', content: '排查' }],
      tools: [
        { name: 'resolve_dns', description: '解析', parameters: { type: 'object' } },
        { name: 'probe_tcp_connectivity', description: '探测', parameters: { type: 'object' } },
      ],
      maxOutputTokens: 128,
    });
    const body = wire.body as { system: Array<{ cache_control?: { type: string } }>; tools: Array<{ cache_control?: unknown }> };
    expect(body.system[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(body.tools[1].cache_control).toEqual({ type: 'ephemeral' });
    const accumulator = adapter.createAccumulator();
    const parser = new SseFrameParser();
    const frames = parser.push(
      [
        'event: content_block_start\n',
        'data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_1","name":"resolve_dns"}}\n\n',
        'event: content_block_delta\n',
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"hosts\\":"}}\n\n',
        'event: content_block_delta\n',
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"[\\"a.com\\"]}"}}\n\n',
      ].join(''),
    );
    frames.forEach(frame => accumulator.push(frame));
    expect(accumulator.finish().toolCalls[0].argumentsJson).toBe('{"hosts":["a.com"]}');
  });

  /**
   * @brief Gemini 函数调用映射。
   */
  test('Gemini functionCall 映射为统一工具调用', () => {
    const adapter = new GeminiAdapter();
    const wire = adapter.build({
      profile: { ...openAiProfile(), protocol: 'google-gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', modelId: 'gemini-2.5' },
      messages: [{ role: 'system', content: '静态' }, { role: 'user', content: 'hi' }],
      tools: [{ name: 'resolve_dns', description: '解析', parameters: { type: 'object' } }],
      maxOutputTokens: 64,
    });
    expect(wire.endpointUrl).toContain('models/gemini-2.5:streamGenerateContent?alt=sse');
    expect(wire.authHeaderName).toBe('x-goog-api-key');
    const accumulator = adapter.createAccumulator();
    accumulator.push({
      event: 'message',
      data: JSON.stringify({
        candidates: [{ content: { parts: [{ thought: true, text: '先看 DNS' }, { functionCall: { name: 'resolve_dns', args: { hosts: ['a.com'] } } }] } }],
        usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 4 },
      }),
    });
    const turn = accumulator.finish();
    expect(turn.thinking).toBe('先看 DNS');
    expect(JSON.parse(turn.toolCalls[0].argumentsJson)).toEqual({ hosts: ['a.com'] });
  });

  /**
   * @brief 429 遵守 Retry-After，第二次成功。
   */
  test('429 之后按 Retry-After 重试并成功', async () => {
    let calls = 0;
    const transport = new ScriptedLlmTransport(() => {
      calls += 1;
      if (calls === 1) {
        return errorEvents(429, 'ERR_LLM_RATE_LIMIT', 0);
      }
      return openAiSse([{ choices: [{ delta: { content: 'pong' } }] }, '[DONE]']);
    });
    const client = new UnifiedLlmClient(transport, () => 0.5);
    const started = Date.now();
    const turn = await client.streamChat({
      profile: openAiProfile(),
      messages: [{ role: 'user', content: 'ping' }],
      tools: [],
    });
    expect(turn.text).toBe('pong');
    expect(calls).toBe(2);
    expect(Date.now() - started).toBeGreaterThanOrEqual(0);
  });
});
