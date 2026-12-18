export type ModelPrice = {
  inputPerMillion: number;
  outputPerMillion: number;
};

// Small static price table (USD per million tokens). Unknown models cost 0 and the
// runner adds a warning to the model.request payload.
const PRICES: Record<string, ModelPrice> = {
  'fake-model': { inputPerMillion: 0, outputPerMillion: 0 },
  'openai/gpt-4o-mini': { inputPerMillion: 0.15, outputPerMillion: 0.6 },
  'gpt-4o-mini': { inputPerMillion: 0.15, outputPerMillion: 0.6 },
  'openai/gpt-4o': { inputPerMillion: 2.5, outputPerMillion: 10 },
  'gpt-4o': { inputPerMillion: 2.5, outputPerMillion: 10 },
  'openai/gpt-4.1-mini': { inputPerMillion: 0.4, outputPerMillion: 1.6 },
  'openai/gpt-4.1': { inputPerMillion: 2, outputPerMillion: 8 },
  'anthropic/claude-3.5-haiku': { inputPerMillion: 0.8, outputPerMillion: 4 },
  'claude-3-5-haiku-latest': { inputPerMillion: 0.8, outputPerMillion: 4 },
  'anthropic/claude-3.5-sonnet': { inputPerMillion: 3, outputPerMillion: 15 },
  'claude-3-5-sonnet-latest': { inputPerMillion: 3, outputPerMillion: 15 },
  'anthropic/claude-sonnet-4': { inputPerMillion: 3, outputPerMillion: 15 },
  'claude-sonnet-4-20250514': { inputPerMillion: 3, outputPerMillion: 15 },
  'anthropic/claude-3.7-sonnet': { inputPerMillion: 3, outputPerMillion: 15 },
  'claude-3-7-sonnet-latest': { inputPerMillion: 3, outputPerMillion: 15 },
  'deepseek/deepseek-v4.1-flash': { inputPerMillion: 0.05, outputPerMillion: 0.48 },
  'qwen/qwen3.7-flash': { inputPerMillion: 0.03, outputPerMillion: 0.13 },
  'openai/gpt-oss-120b': { inputPerMillion: 0.09, outputPerMillion: 0.36 },
  'openai/gpt-oss-20b': { inputPerMillion: 0.03, outputPerMillion: 0.13 },
  'z-ai/glm-5.3-flash': { inputPerMillion: 0.04, outputPerMillion: 0.18 },
  'gpt-5.4-mini': { inputPerMillion: 0.75, outputPerMillion: 4.5 },
  'openai/gpt-5.4-mini': { inputPerMillion: 0.75, outputPerMillion: 4.5 },
  'gpt-5.4-nano': { inputPerMillion: 0.2, outputPerMillion: 1.25 },
  'openai/gpt-5.4-nano': { inputPerMillion: 0.2, outputPerMillion: 1.25 },
  'gpt-6.1-terra': { inputPerMillion: 1, outputPerMillion: 5 },
  'openai/gpt-6.1-terra': { inputPerMillion: 1, outputPerMillion: 5 },
  'gpt-6-luna': { inputPerMillion: 0.1, outputPerMillion: 0.5 },
  'openai/gpt-6-luna': { inputPerMillion: 0.1, outputPerMillion: 0.5 },
  'nvidia/nemotron-3-ultra-550b-a55b': { inputPerMillion: 0.3, outputPerMillion: 1.2 },
  'z-ai/glm-5.3': { inputPerMillion: 0.07, outputPerMillion: 1.4 },
  'qwen/qwen4-35b-a3b': { inputPerMillion: 0.06, outputPerMillion: 0.36 },
  'moonshotai/kimi-k3': { inputPerMillion: 0.19, outputPerMillion: 15.9 },
  // approximate
  'qwen/qwen3.8-27b': { inputPerMillion: 0.1, outputPerMillion: 0.4 },
  'z-ai/glm-5.3:free': { inputPerMillion: 0, outputPerMillion: 0 },
  'nvidia/nemotron-3-ultra-550b-a55b:free': { inputPerMillion: 0, outputPerMillion: 0 },
  'google/gemma-4-31b-it:free': { inputPerMillion: 0, outputPerMillion: 0 },
};

const FREE_PRICE: ModelPrice = { inputPerMillion: 0, outputPerMillion: 0 };

export function priceForModel(model: string | null | undefined): ModelPrice | null {
  if (!model) return null;
  const known = PRICES[model];
  if (known) return known;
  if (model.endsWith(':free')) return FREE_PRICE;
  return null;
}

export function isKnownModel(model: string | null | undefined): boolean {
  return priceForModel(model) !== null;
}

export function computeCostUsd(
  model: string | null | undefined,
  inputTokens: number,
  outputTokens: number,
): number {
  const price = priceForModel(model);
  if (!price) return 0;
  const input = Number.isFinite(inputTokens) ? Math.max(0, inputTokens) : 0;
  const output = Number.isFinite(outputTokens) ? Math.max(0, outputTokens) : 0;
  const cost =
    (input / 1_000_000) * price.inputPerMillion + (output / 1_000_000) * price.outputPerMillion;
  return Math.round((cost + Number.EPSILON) * 1e6) / 1e6;
}
