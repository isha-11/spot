import { computeCostUsd } from './pricing';
import { toOpenAiTools } from './tools';
import type { CompleteRequest, CompleteResponse, LlmMessage, LlmToolCall } from './types';

type OpenRouterMessage =
  | { role: 'system' | 'user'; content: string }
  | {
      role: 'assistant';
      content: string | null;
      tool_calls?: Array<{
        id: string;
        type: 'function';
        function: { name: string; arguments: string };
      }>;
    }
  | { role: 'tool'; tool_call_id: string; content: string };

type OpenRouterResponse = {
  choices?: Array<{
    message?: {
      content?: string | null;
      tool_calls?: Array<{
        id?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    cost?: number;
  };
  error?: { message?: string };
};

export type OpenRouterOptions = {
  apiKey?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Retries on HTTP 429 only. Default 4. */
  maxRetries?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Used for the Retry-After fallback clock in tests. */
  now?: () => number;
};

const MAX_RETRY_WAIT_MS = 90_000;
const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Parse a duration like "1.5s", "7m12s", "250ms" or a bare number of seconds. */
function parseDurationMs(raw: string): number | null {
  const text = raw.trim();
  if (!text) return null;
  if (/^\d+(\.\d+)?$/.test(text)) return Number(text) * 1000;
  const re = /(\d+(?:\.\d+)?)(ms|h|m|s)/g;
  let total = 0;
  let matched = false;
  for (const m of text.matchAll(re)) {
    matched = true;
    const n = Number(m[1]);
    total += m[2] === 'ms' ? n : m[2] === 's' ? n * 1000 : m[2] === 'm' ? n * 60_000 : n * 3_600_000;
  }
  return matched ? total : null;
}

export function retryDelayMs(headers: Headers, attempt: number, now: number = Date.now()): number {
  const retryAfter = headers.get('retry-after');
  let wait: number | null = null;
  if (retryAfter) {
    wait = parseDurationMs(retryAfter);
    if (wait === null) {
      const at = Date.parse(retryAfter);
      if (Number.isFinite(at)) wait = Math.max(0, at - now);
    }
  }
  if (wait === null) {
    const resets = [...headers.entries()]
      .filter(([name]) => name.startsWith('x-ratelimit-reset'))
      .map(([, value]) => parseDurationMs(value))
      .filter((value): value is number => value !== null);
    if (resets.length > 0) wait = Math.max(...resets);
  }
  if (wait === null) wait = Math.min(2000 * 2 ** attempt, 30_000);
  return Math.min(Math.ceil(wait) + 250, MAX_RETRY_WAIT_MS);
}

export function getOpenRouterBaseUrl(): string {
  return (process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/+$/, '');
}

function toOpenRouterMessages(messages: LlmMessage[]): OpenRouterMessage[] {
  return messages.map((message) => {
    if (message.role === 'assistant') {
      const out: OpenRouterMessage = {
        role: 'assistant',
        content: message.content || null,
      };
      if (message.toolCalls && message.toolCalls.length > 0) {
        out.tool_calls = message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) },
        }));
      }
      return out;
    }
    if (message.role === 'tool') {
      return { role: 'tool', tool_call_id: message.toolCallId, content: message.content };
    }
    return { role: message.role, content: message.content };
  });
}

function parseArgs(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { value: parsed };
  } catch {
    return { _raw: raw };
  }
}

export async function openRouterComplete(
  request: CompleteRequest,
  options: OpenRouterOptions = {},
): Promise<CompleteResponse> {
  const apiKey = options.apiKey ?? process.env.OPENROUTER_API_KEY ?? '';
  if (!apiKey) {
    throw new Error('API key is not set (OPENROUTER_API_KEY, or AGENT_API_KEY / JUDGE_API_KEY for the role)');
  }
  const baseUrl = (options.baseUrl ?? getOpenRouterBaseUrl()).replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl ?? fetch;
  const model = request.model ?? '';
  const tools = request.tools ?? [];

  const body: Record<string, unknown> = {
    model,
    messages: toOpenRouterMessages(request.messages),
    temperature: request.temperature ?? 0,
  };
  if (tools.length > 0) {
    body.tools = toOpenAiTools(tools);
    body.tool_choice = 'auto';
  }

  const maxRetries = options.maxRetries ?? 4;
  const sleep = options.sleep ?? defaultSleep;
  let response: Response;
  let text = '';
  for (let attempt = 0; ; attempt++) {
    response = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
        'x-title': 'Spot',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(options.timeoutMs ?? 60000),
    });
    text = await response.text();
    if (response.status !== 429) break;
    if (attempt >= maxRetries) {
      throw new Error(
        `rate limited (429) by ${baseUrl} for model ${model}; gave up after ${maxRetries} retries: ${text.slice(0, 200)}`,
      );
    }
    await sleep(retryDelayMs(response.headers, attempt, options.now?.()));
  }
  let data: OpenRouterResponse = {};
  try {
    data = text ? (JSON.parse(text) as OpenRouterResponse) : {};
  } catch {
    data = {};
  }
  if (!response.ok) {
    const detail = data.error?.message || text.slice(0, 300) || `status ${response.status}`;
    throw new Error(`openrouter request failed (${response.status}): ${detail}`);
  }

  const message = data.choices?.[0]?.message;
  const content = typeof message?.content === 'string' ? message.content : '';
  const toolCalls: LlmToolCall[] = [];
  for (const [index, raw] of (message?.tool_calls ?? []).entries()) {
    const name = raw.function?.name;
    if (!name) continue;
    toolCalls.push({
      id: raw.id ?? `call_${index + 1}`,
      name,
      args: parseArgs(raw.function?.arguments),
    });
  }

  const inputTokens = Number(data.usage?.prompt_tokens ?? 0) || 0;
  const outputTokens = Number(data.usage?.completion_tokens ?? 0) || 0;
  const costUsd = computeCostUsd(model, inputTokens, outputTokens);

  return {
    content,
    toolCalls,
    usage: { inputTokens, outputTokens, costUsd },
  };
}
