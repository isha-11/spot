import { describe, expect, it } from 'vitest';
import { computeCostUsd, isKnownModel, priceForModel } from '../lib/llm/pricing';

const EXPECTED: Array<[string, number, number]> = [
  ['gpt-5.4-mini', 0.75, 4.5],
  ['openai/gpt-5.4-mini', 0.75, 4.5],
  ['gpt-5.4-nano', 0.2, 1.25],
  ['openai/gpt-5.4-nano', 0.2, 1.25],
  ['gpt-6.1-terra', 1, 5],
  ['openai/gpt-6.1-terra', 1, 5],
  ['gpt-6-luna', 0.1, 0.5],
  ['openai/gpt-6-luna', 0.1, 0.5],
  ['nvidia/nemotron-3-ultra-550b-a55b', 0.3, 1.2],
  ['z-ai/glm-5.3', 0.07, 1.4],
  ['qwen/qwen4-35b-a3b', 0.06, 0.36],
  ['moonshotai/kimi-k3', 0.19, 15.9],
];

const ALREADY_PRESENT = [
  'deepseek/deepseek-v4.1-flash',
  'qwen/qwen3.7-flash',
  'openai/gpt-oss-120b',
  'z-ai/glm-5.3:free',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
];

describe('model price table', () => {
  it.each(EXPECTED)('knows %s at %s/%s USD per million tokens', (model, input, output) => {
    expect(isKnownModel(model)).toBe(true);
    expect(priceForModel(model)).toEqual({ inputPerMillion: input, outputPerMillion: output });
  });

  it.each(ALREADY_PRESENT)('still knows %s', (model) => {
    expect(isKnownModel(model)).toBe(true);
  });

  it.each(EXPECTED)('computes cost for %s from input and output tokens', (model, input, output) => {
    expect(computeCostUsd(model, 1_000_000, 0)).toBeCloseTo(input, 6);
    expect(computeCostUsd(model, 0, 1_000_000)).toBeCloseTo(output, 6);
    expect(computeCostUsd(model, 2_000, 500)).toBeCloseTo(
      (2_000 / 1_000_000) * input + (500 / 1_000_000) * output,
      6,
    );
  });

  it('prices kimi-k3 output correctly', () => {
    expect(computeCostUsd('moonshotai/kimi-k3', 10_000, 2_000)).toBeCloseTo(
      0.0019 + 0.0318,
      6,
    );
  });
});
