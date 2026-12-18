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
};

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
    throw new Error('OPENROUTER_API_KEY is not set');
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

  const response = await fetchImpl(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
      'x-title': 'Spot',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(options.timeoutMs ?? 60000),
  });

  const text = await response.text();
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
