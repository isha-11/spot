import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  anthropicComplete,
  complete,
  computeCostUsd,
  fakeComplete,
  getFakeCalls,
  isKnownModel,
  openRouterComplete,
  resetFakeProvider,
  setFakeScript,
  type LlmMessage,
} from '../lib/llm';

type CapturedRequest = {
  url: string;
  method: string;
  headers: http.IncomingHttpHeaders;
  body: Record<string, unknown> | null;
};

async function startStub(
  status: number,
  responseBody: unknown,
): Promise<{ url: string; requests: CapturedRequest[]; close: () => Promise<void> }> {
  const requests: CapturedRequest[] = [];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let body: Record<string, unknown> | null = null;
    try {
      body = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    } catch {
      body = null;
    }
    requests.push({
      url: req.url ?? '',
      method: req.method ?? '',
      headers: req.headers,
      body,
    });
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(responseBody));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

const sampleMessages: LlmMessage[] = [
  { role: 'system', content: 'You are Spot.' },
  { role: 'user', content: 'Audit showcase.' },
  { role: 'assistant', content: 'Checking.', toolCalls: [{ id: 'call_1', name: 'get_account_summary', args: { from: '2026-11-17', to: '2026-12-16' } }] },
  { role: 'tool', toolCallId: 'call_1', name: 'get_account_summary', content: '{"ok":true}' },
];

const sampleTools = [
  {
    name: 'get_account_summary',
    description: 'Summary',
    parameters: {
      type: 'object',
      properties: { from: { type: 'string' }, to: { type: 'string' } },
      required: ['from', 'to'],
    },
  },
];

describe('llm pricing and fake provider', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    resetFakeProvider();
    for (const key of ['LLM_PROVIDER', 'OPENROUTER_API_KEY', 'OPENROUTER_BASE_URL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'AGENT_MODEL']) {
      if (originalEnv[key] === undefined) delete process.env[key];
      else process.env[key] = originalEnv[key];
    }
  });

  it('prices known models and returns 0 for unknown models', () => {
    expect(isKnownModel('openai/gpt-4o-mini')).toBe(true);
    expect(isKnownModel('fake-model')).toBe(true);
    expect(isKnownModel('mystery/model')).toBe(false);
    expect(computeCostUsd('openai/gpt-4o', 1_000_000, 0)).toBeCloseTo(2.5, 6);
    expect(computeCostUsd('openai/gpt-4o', 0, 1_000_000)).toBeCloseTo(10, 6);
    expect(computeCostUsd('mystery/model', 1_000_000, 1_000_000)).toBe(0);
    expect(computeCostUsd('fake-model', 1000, 1000)).toBe(0);
  });

  it('fake provider returns a plain final message with no tool calls when unscripted', async () => {
    const response = await fakeComplete({
      model: 'fake-model',
      messages: [{ role: 'user', content: 'hi' }],
      tools: sampleTools,
      step: 1,
    });
    expect(response.toolCalls).toEqual([]);
    expect(response.content.length).toBeGreaterThan(0);
    expect(response.usage).toEqual({ inputTokens: 0, outputTokens: 0, costUsd: 0 });
  });

  it('fake provider replays scripted steps by step number with deterministic tool call ids', async () => {
    setFakeScript([
      {
        content: 'step one',
        toolCalls: [{ name: 'get_account_summary', args: { from: 'a', to: 'b' } }],
        usage: { inputTokens: 11, outputTokens: 7, costUsd: 0.02 },
      },
      { content: 'final', usage: { inputTokens: 3, outputTokens: 2 } },
    ]);

    const first = await fakeComplete({ model: 'fake-model', messages: [], step: 1 });
    expect(first.content).toBe('step one');
    expect(first.toolCalls).toEqual([
      { id: 'call_1_1', name: 'get_account_summary', args: { from: 'a', to: 'b' } },
    ]);
    expect(first.usage).toEqual({ inputTokens: 11, outputTokens: 7, costUsd: 0.02 });

    // Repeating the same step returns the same scripted response (resume-friendly).
    const repeated = await fakeComplete({ model: 'fake-model', messages: [], step: 1 });
    expect(repeated.toolCalls).toEqual(first.toolCalls);

    const second = await fakeComplete({ model: 'fake-model', messages: [], step: 2 });
    expect(second.content).toBe('final');
    expect(second.toolCalls).toEqual([]);
    // fake-model is known at zero price, so cost comes from the price table (0).
    expect(second.usage.costUsd).toBe(0);
    expect(second.usage.inputTokens).toBe(3);

    const third = await fakeComplete({ model: 'fake-model', messages: [], step: 3 });
    expect(third.toolCalls).toEqual([]);
    expect(getFakeCalls().map((call) => call.step)).toEqual([1, 1, 2, 3]);
  });

  it('complete() defaults to the fake provider without keys', async () => {
    delete process.env.LLM_PROVIDER;
    delete process.env.AGENT_MODEL;
    setFakeScript([{ content: 'scripted final', usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 } }]);
    const response = await complete({
      messages: [{ role: 'user', content: 'audit' }],
      tools: sampleTools,
      step: 1,
    });
    expect(response.content).toBe('scripted final');
    expect(response.toolCalls).toEqual([]);
  });

  it('complete() selects openrouter via LLM_PROVIDER', async () => {
    const stub = await startStub(200, {
      choices: [{ message: { content: 'ok', tool_calls: [] } }],
      usage: { prompt_tokens: 5, completion_tokens: 5 },
    });
    try {
      process.env.LLM_PROVIDER = 'openrouter';
      process.env.OPENROUTER_API_KEY = 'test-key';
      process.env.OPENROUTER_BASE_URL = stub.url;
      process.env.AGENT_MODEL = 'openai/gpt-4o-mini';
      const response = await complete({
        messages: [{ role: 'user', content: 'audit' }],
        tools: sampleTools,
      });
      expect(response.content).toBe('ok');
      expect(stub.requests).toHaveLength(1);
      expect(stub.requests[0]!.url).toBe('/chat/completions');
      expect(stub.requests[0]!.body?.model).toBe('openai/gpt-4o-mini');
    } finally {
      await stub.close();
    }
  });
});

describe('openrouter adapter', () => {
  it('sends OpenAI tool schemas and messages, then parses tool calls and usage', async () => {
    const stub = await startStub(200, {
      choices: [
        {
          message: {
            content: 'Let me look.',
            tool_calls: [
              {
                id: 'call_abc',
                type: 'function',
                function: {
                  name: 'get_account_summary',
                  arguments: '{"from":"2026-11-17","to":"2026-12-16"}',
                },
              },
            ],
          },
        },
      ],
      usage: { prompt_tokens: 1000, completion_tokens: 500 },
    });
    try {
      const response = await openRouterComplete(
        {
          model: 'openai/gpt-4o',
          messages: sampleMessages,
          tools: sampleTools,
          temperature: 0.2,
        },
        { apiKey: 'or-key', baseUrl: stub.url },
      );

      expect(stub.requests).toHaveLength(1);
      const request = stub.requests[0]!;
      expect(request.method).toBe('POST');
      expect(request.url).toBe('/chat/completions');
      expect(request.headers.authorization).toBe('Bearer or-key');
      expect(request.body).toMatchObject({
        model: 'openai/gpt-4o',
        temperature: 0.2,
        tool_choice: 'auto',
      });
      const sentMessages = request.body!.messages as Array<Record<string, unknown>>;
      expect(sentMessages[0]).toEqual({ role: 'system', content: 'You are Spot.' });
      expect(sentMessages[1]).toEqual({ role: 'user', content: 'Audit showcase.' });
      expect(sentMessages[2]).toMatchObject({
        role: 'assistant',
        content: 'Checking.',
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: {
              name: 'get_account_summary',
              arguments: '{"from":"2026-11-17","to":"2026-12-16"}',
            },
          },
        ],
      });
      expect(sentMessages[3]).toEqual({
        role: 'tool',
        tool_call_id: 'call_1',
        content: '{"ok":true}',
      });
      const sentTools = request.body!.tools as Array<Record<string, unknown>>;
      expect(sentTools[0]).toEqual({
        type: 'function',
        function: {
          name: 'get_account_summary',
          description: 'Summary',
          parameters: sampleTools[0]!.parameters,
        },
      });

      expect(response.content).toBe('Let me look.');
      expect(response.toolCalls).toEqual([
        {
          id: 'call_abc',
          name: 'get_account_summary',
          args: { from: '2026-11-17', to: '2026-12-16' },
        },
      ]);
      expect(response.usage.inputTokens).toBe(1000);
      expect(response.usage.outputTokens).toBe(500);
      expect(response.usage.costUsd).toBeCloseTo(
        computeCostUsd('openai/gpt-4o', 1000, 500),
        8,
      );
    } finally {
      await stub.close();
    }
  });

  it('throws on provider errors', async () => {
    const stub = await startStub(429, { error: { message: 'rate limited' } });
    try {
      await expect(
        openRouterComplete(
          { model: 'openai/gpt-4o-mini', messages: [{ role: 'user', content: 'hi' }] },
          { apiKey: 'or-key', baseUrl: stub.url, maxRetries: 1, sleep: async () => {} },
        ),
      ).rejects.toThrow(/429.*rate limited/);
    } finally {
      await stub.close();
    }
  });
});

describe('anthropic adapter', () => {
  it('sends Messages API payload with input_schema tools and parses tool_use blocks', async () => {
    const stub = await startStub(200, {
      content: [
        { type: 'text', text: 'Looking at the account. ' },
        { type: 'tool_use', id: 'toolu_1', name: 'get_account_summary', input: { from: '2026-11-17', to: '2026-12-16' } },
      ],
      usage: { input_tokens: 2000, output_tokens: 500 },
    });
    try {
      const response = await anthropicComplete(
        {
          model: 'claude-3-5-haiku-latest',
          messages: sampleMessages,
          tools: sampleTools,
          temperature: 0.1,
        },
        { apiKey: 'ant-key', baseUrl: stub.url },
      );

      expect(stub.requests).toHaveLength(1);
      const request = stub.requests[0]!;
      expect(request.method).toBe('POST');
      expect(request.url).toBe('/v1/messages');
      expect(request.headers['x-api-key']).toBe('ant-key');
      expect(request.headers['anthropic-version']).toBe('2023-06-01');
      expect(request.body?.model).toBe('claude-3-5-haiku-latest');
      expect(request.body?.system).toBe('You are Spot.');
      expect(request.body?.temperature).toBe(0.1);

      const sentMessages = request.body!.messages as Array<{ role: string; content: unknown }>;
      expect(sentMessages[0]).toEqual({
        role: 'user',
        content: [{ type: 'text', text: 'Audit showcase.' }],
      });
      expect(sentMessages[1]).toEqual({
        role: 'assistant',
        content: [
          { type: 'text', text: 'Checking.' },
          {
            type: 'tool_use',
            id: 'call_1',
            name: 'get_account_summary',
            input: { from: '2026-11-17', to: '2026-12-16' },
          },
        ],
      });
      expect(sentMessages[2]).toEqual({
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'call_1', content: '{"ok":true}' }],
      });

      const sentTools = request.body!.tools as Array<Record<string, unknown>>;
      expect(sentTools[0]).toEqual({
        name: 'get_account_summary',
        description: 'Summary',
        input_schema: sampleTools[0]!.parameters,
      });

      expect(response.content).toBe('Looking at the account. ');
      expect(response.toolCalls).toEqual([
        {
          id: 'toolu_1',
          name: 'get_account_summary',
          args: { from: '2026-11-17', to: '2026-12-16' },
        },
      ]);
      expect(response.usage.inputTokens).toBe(2000);
      expect(response.usage.outputTokens).toBe(500);
      expect(response.usage.costUsd).toBeCloseTo(
        computeCostUsd('claude-3-5-haiku-latest', 2000, 500),
        8,
      );
    } finally {
      await stub.close();
    }
  });

  it('throws on provider errors', async () => {
    const stub = await startStub(500, { error: { message: 'boom' } });
    try {
      await expect(
        anthropicComplete(
          { model: 'claude-3-5-haiku-latest', messages: [{ role: 'user', content: 'hi' }] },
          { apiKey: 'ant-key', baseUrl: stub.url },
        ),
      ).rejects.toThrow(/500.*boom/);
    } finally {
      await stub.close();
    }
  });
});
