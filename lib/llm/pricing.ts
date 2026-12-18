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
};

export function priceForModel(model: string | null | undefined): ModelPrice | null {
  if (!model) return null;
  return PRICES[model] ?? null;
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
