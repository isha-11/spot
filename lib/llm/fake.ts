import { computeCostUsd } from './pricing';
import type { CompleteRequest, CompleteResponse, LlmToolCall, LlmUsage } from './types';

export type FakeToolCall = {
  id?: string;
  name: string;
  args: Record<string, unknown>;
};

export type FakeStep = {
  content?: string;
  toolCalls?: FakeToolCall[];
  usage?: Partial<LlmUsage>;
  /** Test hook: wait before returning this step's response. */
  delayMs?: number;
};

export type FakeCallRecord = {
  step: number;
  model: string | null;
  messageCount: number;
  toolNames: string[];
};

type FakeState = {
  script: FakeStep[];
  calls: FakeCallRecord[];
};

const globalForFake = globalThis as typeof globalThis & { __spotFakeLlm?: FakeState };

function state(): FakeState {
  if (!globalForFake.__spotFakeLlm) {
    globalForFake.__spotFakeLlm = { script: [], calls: [] };
  }
  return globalForFake.__spotFakeLlm;
}

/** Configure the scripted responses for the fake provider. Indexed by step (1-based). */
export function setFakeScript(steps: FakeStep[]): void {
  state().script = steps.map((step) => structuredClone(step));
}

/** Clear both the script and recorded calls. */
export function resetFakeProvider(): void {
  globalForFake.__spotFakeLlm = { script: [], calls: [] };
}

/** Clear only recorded calls (keeps the script). */
export function resetFakeCalls(): void {
  state().calls = [];
}

export function getFakeCalls(): FakeCallRecord[] {
  return [...state().calls];
}

const DEFAULT_FINAL_CONTENT = 'Audit review complete. No further changes proposed.';

export async function fakeComplete(request: CompleteRequest): Promise<CompleteResponse> {
  const current = state();
  const step = request.step && request.step > 0 ? Math.floor(request.step) : current.calls.length + 1;
  const model = request.model ?? 'fake-model';
  current.calls.push({
    step,
    model: request.model ?? null,
    messageCount: request.messages.length,
    toolNames: (request.tools ?? []).map((tool) => tool.name),
  });

  const scripted: FakeStep | undefined = current.script[step - 1];
  if (!scripted) {
    // No script for this turn/step: plain final message, no tool calls, no invented proposals.
    const usage: LlmUsage = {
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
    };
    return { content: DEFAULT_FINAL_CONTENT, toolCalls: [], usage };
  }

  if (scripted.delayMs && scripted.delayMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, scripted.delayMs));
  }

  const inputTokens = scripted.usage?.inputTokens ?? 120;
  const outputTokens = scripted.usage?.outputTokens ?? 30;
  const costUsd =
    scripted.usage?.costUsd ?? computeCostUsd(model, inputTokens, outputTokens);

  const toolCalls: LlmToolCall[] = (scripted.toolCalls ?? []).map((call, index) => ({
    id: call.id ?? `call_${step}_${index + 1}`,
    name: call.name,
    args: structuredClone(call.args ?? {}),
  }));

  return {
    content: scripted.content ?? '',
    toolCalls,
    usage: { inputTokens, outputTokens, costUsd },
  };
}
