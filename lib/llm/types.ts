export type LlmRole = 'system' | 'user' | 'assistant' | 'tool';

export type LlmToolCall = {
  id: string;
  name: string;
  args: Record<string, unknown>;
};

export type LlmMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: LlmToolCall[] }
  | { role: 'tool'; toolCallId: string; name?: string; content: string };

export type LlmTool = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type LlmUsage = {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
};

export type CompleteRequest = {
  model?: string;
  messages: LlmMessage[];
  tools?: LlmTool[];
  temperature?: number;
  step?: number;
};

export type CompleteResponse = {
  content: string;
  toolCalls: LlmToolCall[];
  usage: LlmUsage;
};

export type LlmProvider = 'fake' | 'openrouter' | 'anthropic';

export function getProvider(): LlmProvider {
  const raw = (process.env.LLM_PROVIDER ?? 'fake').trim().toLowerCase();
  if (raw === 'openrouter' || raw === 'anthropic' || raw === 'fake') return raw;
  return 'fake';
}

export function defaultModelForProvider(provider: LlmProvider = getProvider()): string {
  const envModel = (process.env.AGENT_MODEL ?? '').trim();
  if (envModel) return envModel;
  if (provider === 'openrouter') return 'openai/gpt-4o-mini';
  if (provider === 'anthropic') return 'claude-3-5-haiku-latest';
  return 'fake-model';
}
