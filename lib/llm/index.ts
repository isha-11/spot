import { anthropicComplete } from './anthropic';
import { fakeComplete } from './fake';
import { openRouterComplete } from './openrouter';
import { defaultModelForProvider, getProvider } from './types';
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

// `step` lets the fake provider replay a deterministic script; real providers ignore it.
export async function complete(request: CompleteRequest): Promise<CompleteResponse> {
  const provider = getProvider();
  const model = request.model || defaultModelForProvider(provider);
  const withModel: CompleteRequest = { ...request, model };
  if (provider === 'openrouter') return openRouterComplete(withModel);
  if (provider === 'anthropic') return anthropicComplete(withModel);
  return fakeComplete(withModel);
}
