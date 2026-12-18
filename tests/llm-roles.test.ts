import { describe, expect, it } from 'vitest';
import {
  computeCostUsd,
  createCompleteFn,
  isKnownModel,
  openRouterComplete,
  resolveAgentRole,
  resolveJudgeRole,
} from '../lib/llm';
import { unpricedModels, parseArgs } from '../eval/cli';
import { resolveJudgeConfig } from '../eval/judge';

const okBody = { choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 1000, completion_tokens: 1000 } };
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const req = { model: 'openai/gpt-oss-120b', messages: [{ role: 'user' as const, content: 'hi' }] };

describe('role config', () => {
  it('agent falls back to OPENROUTER_* and overrides with AGENT_*', () => {
    const base = { LLM_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'or', OPENROUTER_BASE_URL: 'https://or.test/v1/' };
    expect(resolveAgentRole(base)).toMatchObject({ kind: 'openai-compatible', baseUrl: 'https://or.test/v1', apiKey: 'or' });
    expect(resolveAgentRole({ ...base, AGENT_BASE_URL: 'https://a.test/v1', AGENT_API_KEY: 'ak' })).toMatchObject({
      baseUrl: 'https://a.test/v1',
      apiKey: 'ak',
    });
    expect(resolveAgentRole({}).kind).toBe('fake');
  });

  it('judge falls back to agent, and a different host never inherits the agent key', () => {
    const agent = { LLM_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'or' };
    expect(resolveJudgeRole(agent)).toMatchObject({ kind: 'openai-compatible', apiKey: 'or' });
    const groq = resolveJudgeRole({ ...agent, JUDGE_BASE_URL: 'https://api.groq.com/openai/v1' });
    expect(groq.apiKey).toBe('');
    expect(resolveJudgeRole({ ...agent, JUDGE_BASE_URL: 'https://g.test/v1', JUDGE_API_KEY: 'gk' })).toMatchObject({
      baseUrl: 'https://g.test/v1',
      apiKey: 'gk',
    });
    expect(resolveJudgeRole({ ...agent, JUDGE_PROVIDER: 'fake' }).kind).toBe('fake');
  });

  it('judge uses a different base URL and key than the agent', async () => {
    const env = {
      LLM_PROVIDER: 'openrouter',
      OPENROUTER_API_KEY: 'or-key',
      OPENROUTER_BASE_URL: 'https://or.test/v1',
      JUDGE_BASE_URL: 'https://groq.test/openai/v1',
      JUDGE_API_KEY: 'groq-key',
      JUDGE_MODEL: 'openai/gpt-oss-120b',
    };
    const calls: Array<{ url: string; auth: string }> = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, auth: (init.headers as Record<string, string>).authorization! });
      return json(200, okBody);
    }) as unknown as typeof fetch;
    await createCompleteFn('judge', { env, adapter: { fetchImpl } })(req);
    await createCompleteFn('agent', { env, adapter: { fetchImpl } })({ ...req, model: 'openai/gpt-4o-mini' });
    expect(calls).toEqual([
      { url: 'https://groq.test/openai/v1/chat/completions', auth: 'Bearer groq-key' },
      { url: 'https://or.test/v1/chat/completions', auth: 'Bearer or-key' },
    ]);
  });

  it('eval resolveJudgeConfig works with a judge host different from the agent', () => {
    const env = { JUDGE_MODEL: 'm', LLM_PROVIDER: 'openrouter', OPENROUTER_API_KEY: 'or', JUDGE_BASE_URL: 'https://g.test/v1' };
    expect(resolveJudgeConfig(env)).toBeNull();
    expect(resolveJudgeConfig({ ...env, JUDGE_API_KEY: 'gk' })?.model).toBe('m');
    expect(resolveJudgeConfig({ JUDGE_MODEL: 'm', LLM_PROVIDER: 'fake', JUDGE_BASE_URL: 'https://g.test/v1', JUDGE_API_KEY: 'gk' })?.model).toBe('m');
  });
});

describe('429 handling', () => {
  const opts = (responses: Response[], sleeps: number[]) => ({
    apiKey: 'k',
    baseUrl: 'https://x.test/v1',
    sleep: async (ms: number) => void sleeps.push(ms),
    fetchImpl: (async () => responses.shift()!) as unknown as typeof fetch,
  });

  it('retries honoring Retry-After then succeeds', async () => {
    const sleeps: number[] = [];
    const res = await openRouterComplete(req, opts([json(429, {}, { 'retry-after': '3' }), json(429, {}, { 'x-ratelimit-reset-tokens': '7.5s' }), json(200, okBody)], sleeps));
    expect(res.content).toBe('ok');
    expect(sleeps).toEqual([3250, 7750]);
  });

  it('gives a clear error after exhausting retries', async () => {
    const sleeps: number[] = [];
    const rs = Array.from({ length: 3 }, () => json(429, { error: { message: 'slow down' } }, { 'retry-after': '1' }));
    await expect(openRouterComplete(req, { ...opts(rs, sleeps), maxRetries: 2 })).rejects.toThrow(/rate limited \(429\).*gave up after 2 retries/);
    expect(sleeps).toHaveLength(2);
  });

  it('does not retry other 4xx', async () => {
    const sleeps: number[] = [];
    await expect(openRouterComplete(req, opts([json(400, { error: { message: 'bad' } })], sleeps))).rejects.toThrow(/\(400\)/);
    expect(sleeps).toEqual([]);
  });
});

describe('pricing and guard', () => {
  it('prices the new models and treats :free as known zero cost', () => {
    expect(computeCostUsd('openai/gpt-oss-120b', 1_000_000, 1_000_000)).toBeCloseTo(0.45, 6);
    expect(computeCostUsd('deepseek/deepseek-v4.1-flash', 1_000_000, 0)).toBeCloseTo(0.05, 6);
    expect(isKnownModel('some/new-model:free')).toBe(true);
    expect(computeCostUsd('some/new-model:free', 1000, 1000)).toBe(0);
    expect(isKnownModel('some/new-model')).toBe(false);
  });

  it('refuses unpriced models only when SPEND_CAP_USD is set', () => {
    expect(unpricedModels('x/unknown', {})).toEqual([]);
    expect(unpricedModels('x/unknown', { SPEND_CAP_USD: '5', JUDGE_MODEL: 'openai/gpt-oss-120b' })).toEqual(['x/unknown']);
    expect(unpricedModels('openai/gpt-oss-20b', { SPEND_CAP_USD: '5', JUDGE_MODEL: 'y/unk' })).toEqual(['y/unk']);
    expect(unpricedModels('a:free', { SPEND_CAP_USD: '5' })).toEqual([]);
    expect(parseArgs(['--allow-unpriced']).allowUnpriced).toBe(true);
  });
});

describe('hermetic test env', () => {
  it('runs with the fake provider and no real keys', () => {
    expect(process.env.LLM_PROVIDER).toBe('fake');
    for (const key of ['OPENROUTER_API_KEY', 'ANTHROPIC_API_KEY', 'GROQ_API_KEY', 'AGENT_API_KEY', 'JUDGE_API_KEY']) {
      expect(process.env[key] ?? '').toBe('');
    }
    expect(resolveAgentRole().kind).toBe('fake');
  });
});
