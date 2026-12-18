import { anthropicComplete } from './anthropic';
import { fakeComplete } from './fake';
import { openRouterComplete, type OpenRouterOptions } from './openrouter';
import { defaultModelForProvider, type CompleteRequest, type CompleteResponse } from './types';

export type LlmRoleName = 'agent' | 'judge';
export type RoleKind = 'openai-compatible' | 'anthropic' | 'fake';
export type Env = Record<string, string | undefined>;

export type RoleConfig = {
  kind: RoleKind;
  baseUrl: string;
  apiKey: string;
  /** True when the role is configured with its own host or key rather than inherited. */
  overridden: boolean;
};

const DEFAULT_BASE_URL = 'https://openrouter.ai/api/v1';

function clean(value: string | undefined): string {
  return (value ?? '').trim();
}

function parseKind(raw: string): RoleKind | null {
  const v = raw.toLowerCase();
  if (v === 'openrouter' || v === 'openai-compatible' || v === 'openai') return 'openai-compatible';
  if (v === 'anthropic') return 'anthropic';
  if (v === 'fake') return 'fake';
  return null;
}

export function resolveAgentRole(env: Env = process.env): RoleConfig {
  const kind = parseKind(clean(env.LLM_PROVIDER) || 'fake') ?? 'fake';
  if (kind === 'anthropic') {
    return { kind, baseUrl: '', apiKey: clean(env.ANTHROPIC_API_KEY), overridden: false };
  }
  const baseUrl = (clean(env.AGENT_BASE_URL) || clean(env.OPENROUTER_BASE_URL) || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const apiKey = clean(env.AGENT_API_KEY) || clean(env.OPENROUTER_API_KEY);
  return { kind, baseUrl, apiKey, overridden: Boolean(clean(env.AGENT_BASE_URL) || clean(env.AGENT_API_KEY)) };
}

/**
 * Judge falls back to the agent settings, except that an inherited key is never sent to a
 * different host: if JUDGE_BASE_URL is set, only JUDGE_API_KEY is used.
 */
export function resolveJudgeRole(env: Env = process.env): RoleConfig {
  const agent = resolveAgentRole(env);
  const explicit = parseKind(clean(env.JUDGE_PROVIDER));
  const judgeBase = clean(env.JUDGE_BASE_URL).replace(/\/+$/, '');
  const judgeKey = clean(env.JUDGE_API_KEY);
  const kind: RoleKind = explicit ?? (judgeBase ? 'openai-compatible' : agent.kind);
  if (kind === 'anthropic') {
    return { kind, baseUrl: '', apiKey: judgeKey || clean(env.ANTHROPIC_API_KEY), overridden: Boolean(judgeKey) };
  }
  if (kind === 'fake') return { kind, baseUrl: '', apiKey: '', overridden: Boolean(explicit) };
  const baseUrl = judgeBase || (agent.kind === 'openai-compatible' ? agent.baseUrl : DEFAULT_BASE_URL);
  const apiKey = judgeKey || (judgeBase ? '' : agent.kind === 'openai-compatible' ? agent.apiKey : clean(env.OPENROUTER_API_KEY));
  return { kind, baseUrl, apiKey, overridden: Boolean(judgeBase || judgeKey || explicit) };
}

export function resolveRoleConfig(role: LlmRoleName, env: Env = process.env): RoleConfig {
  return role === 'judge' ? resolveJudgeRole(env) : resolveAgentRole(env);
}

export type CreateCompleteOptions = {
  env?: Env;
  adapter?: Pick<OpenRouterOptions, 'fetchImpl' | 'sleep' | 'maxRetries' | 'timeoutMs' | 'now'>;
};

export function createCompleteFn(
  role: LlmRoleName,
  options: CreateCompleteOptions = {},
): (request: CompleteRequest) => Promise<CompleteResponse> {
  return async (request) => {
    const env = options.env ?? process.env;
    const config = resolveRoleConfig(role, env);
    const model =
      request.model ||
      (role === 'judge' ? clean(env.JUDGE_MODEL) : '') ||
      defaultModelForProvider(config.kind === 'openai-compatible' ? 'openrouter' : config.kind);
    const withModel: CompleteRequest = { ...request, model };
    if (config.kind === 'openai-compatible') {
      return openRouterComplete(withModel, {
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        ...options.adapter,
      });
    }
    if (config.kind === 'anthropic') return anthropicComplete(withModel, config.apiKey ? { apiKey: config.apiKey } : {});
    return fakeComplete(withModel);
  };
}
