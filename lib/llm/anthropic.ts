import { computeCostUsd } from './pricing';
import { toAnthropicTools } from './tools';
import type { CompleteRequest, CompleteResponse, LlmMessage, LlmToolCall } from './types';

type AnthropicContentBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string };

type AnthropicMessage = {
  role: 'user' | 'assistant';
  content: string | AnthropicContentBlock[];
};

type AnthropicResponse = {
  content?: AnthropicContentBlock[];
  usage?: { input_tokens?: number; output_tokens?: number };
  error?: { message?: string };
};

export type AnthropicOptions = {
  apiKey?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxTokens?: number;
};

export function getAnthropicBaseUrl(): string {
  return (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/+$/, '');
}

function buildAnthropicPayload(messages: LlmMessage[]): {
  system: string | undefined;
  messages: AnthropicMessage[];
} {
  const systemParts: string[] = [];
  const converted: AnthropicMessage[] = [];

  const push = (role: 'user' | 'assistant', content: AnthropicContentBlock) => {
    const last = converted[converted.length - 1];
    if (last && last.role === role) {
      if (typeof last.content === 'string') {
        last.content = [{ type: 'text', text: last.content }, content];
      } else {
        last.content.push(content);
      }
      return;
    }
    converted.push({ role, content: [content] });
  };

  for (const message of messages) {
    if (message.role === 'system') {
      systemParts.push(message.content);
      continue;
    }
    if (message.role === 'user') {
      push('user', { type: 'text', text: message.content });
      continue;
    }
    if (message.role === 'assistant') {
      const blocks: AnthropicContentBlock[] = [];
      if (message.content) blocks.push({ type: 'text', text: message.content });
      for (const call of message.toolCalls ?? []) {
        blocks.push({ type: 'tool_use', id: call.id, name: call.name, input: call.args ?? {} });
      }
      if (blocks.length === 0) blocks.push({ type: 'text', text: '' });
      if (blocks.length === 1) {
        push('assistant', blocks[0]!);
      } else {
        for (const block of blocks) push('assistant', block);
      }
      continue;
    }
    if (message.role === 'tool') {
      push('user', {
        type: 'tool_result',
        tool_use_id: message.toolCallId,
        content: message.content,
      });
    }
  }

  return {
    system: systemParts.length > 0 ? systemParts.join('\n\n') : undefined,
    messages: converted,
  };
}

export async function anthropicComplete(
  request: CompleteRequest,
  options: AnthropicOptions = {},
): Promise<CompleteResponse> {
  const apiKey = options.apiKey ?? process.env.ANTHROPIC_API_KEY ?? '';
  if (!apiKey) {
    throw new Error('ANTHROPIC_API_KEY is not set');
  }
  const baseUrl = (options.baseUrl ?? getAnthropicBaseUrl()).replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl ?? fetch;
  const model = request.model ?? '';
  const tools = request.tools ?? [];
  const payload = buildAnthropicPayload(request.messages);

  const body: Record<string, unknown> = {
    model,
    max_tokens: options.maxTokens ?? 2048,
    temperature: request.temperature ?? 0,
    messages: payload.messages,
  };
  if (payload.system !== undefined) body.system = payload.system;
  if (tools.length > 0) body.tools = toAnthropicTools(tools);

  const response = await fetchImpl(`${baseUrl}/v1/messages`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(options.timeoutMs ?? 60000),
  });

  const text = await response.text();
  let data: AnthropicResponse = {};
  try {
    data = text ? (JSON.parse(text) as AnthropicResponse) : {};
  } catch {
    data = {};
  }
  if (!response.ok) {
    const detail = data.error?.message || text.slice(0, 300) || `status ${response.status}`;
    throw new Error(`anthropic request failed (${response.status}): ${detail}`);
  }

  let content = '';
  const toolCalls: LlmToolCall[] = [];
  for (const block of data.content ?? []) {
    if (block.type === 'text') {
      content += block.text;
    } else if (block.type === 'tool_use') {
      toolCalls.push({ id: block.id, name: block.name, args: block.input ?? {} });
    }
  }

  const inputTokens = Number(data.usage?.input_tokens ?? 0) || 0;
  const outputTokens = Number(data.usage?.output_tokens ?? 0) || 0;
  const costUsd = computeCostUsd(model, inputTokens, outputTokens);

  return { content, toolCalls, usage: { inputTokens, outputTokens, costUsd } };
}
