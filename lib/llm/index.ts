import { createCompleteFn, type LlmRoleName } from './roles';
import type { CompleteRequest, CompleteResponse } from './types';

export * from './types';
export * from './pricing';
export * from './tools';
export {
  fakeComplete,
  setFakeScript,
  resetFakeProvider,
  resetFakeCalls,
  getFakeCalls,
  type FakeStep,
  type FakeToolCall,
  type FakeCallRecord,
} from './fake';
export { openRouterComplete, type OpenRouterOptions } from './openrouter';
export { anthropicComplete, type AnthropicOptions } from './anthropic';

export * from './roles';

// `step` lets the fake provider replay a deterministic script; real providers ignore it.
export async function complete(
  request: CompleteRequest,
  options: { role?: LlmRoleName } = {},
): Promise<CompleteResponse> {
  return createCompleteFn(options.role ?? 'agent')(request);
}
