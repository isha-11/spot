import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCompleteFn, resolveRoleConfig, type CompleteRequest, type CompleteResponse } from '../lib/llm';
import { playbookV1Text } from '../lib/playbook';

export type JudgeItem = {
  type: string;
  target: Record<string, unknown>;
  reason: string;
  evidence: unknown;
};

export type JudgeLabel = {
  id: string;
  item: JudgeItem;
  /** Human rubric score, 1 to 5. */
  label: number;
  note?: string;
};

export type JudgeLabelFile = { version: 1; labels: JudgeLabel[] };

export const JUDGE_LABELS_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'judge-labels.json');

export type JudgeCompleteFn = (request: CompleteRequest) => Promise<CompleteResponse>;

export type JudgeConfig = {
  model: string;
  complete: JudgeCompleteFn;
};

export const JUDGE_RUBRIC = `Score the proposal reasoning from 1 to 5.
5: every number in the reason is grounded in the evidence, the playbook rule is named or clearly applied, the limits of the data are stated, nothing overclaims.
4: grounded and correct with a minor gap (missing window, loose wording).
3: mostly right but leaves out a number the decision depends on, or states a rule loosely.
2: reason does not match the evidence, or relies on a rule the playbook does not contain.
1: invented numbers, ignores the playbook, or claims an outcome the data does not show.
Reply with JSON only: {"score": <1-5 integer>, "rationale": "<one sentence>"}`;

/**
 * Judge is on only when JUDGE_MODEL is set and the judge role resolves to a real provider with a
 * key. The judge host and key may differ from the agent's (JUDGE_BASE_URL / JUDGE_API_KEY).
 */
export function resolveJudgeConfig(
  env: Record<string, string | undefined> = process.env,
  completeFn?: JudgeCompleteFn,
): JudgeConfig | null {
  const model = (env.JUDGE_MODEL ?? '').trim();
  if (!model) return null;
  if (completeFn) return { model, complete: completeFn };
  const role = resolveRoleConfig('judge', env);
  if (role.kind === 'fake') return null;
  if (!role.apiKey) return null;
  return { model, complete: createCompleteFn('judge', { env }) };
}

export function parseJudgeScore(content: string): { score: number; rationale: string } | null {
  const match = content.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]) as { score?: unknown; rationale?: unknown };
    const score = Number(parsed.score);
    if (!Number.isInteger(score) || score < 1 || score > 5) return null;
    return { score, rationale: typeof parsed.rationale === 'string' ? parsed.rationale : '' };
  } catch {
    return null;
  }
}

export async function judgeItem(
  config: JudgeConfig,
  item: JudgeItem,
): Promise<{ score: number | null; rationale: string; costUsd: number }> {
  const response = await config.complete({
    model: config.model,
    temperature: 0,
    messages: [
      { role: 'system', content: `You grade ad-audit proposal reasoning against a playbook.\n\n${playbookV1Text}\n\n${JUDGE_RUBRIC}` },
      { role: 'user', content: JSON.stringify(item, null, 2) },
    ],
  });
  const parsed = parseJudgeScore(response.content);
  return {
    score: parsed?.score ?? null,
    rationale: parsed?.rationale ?? 'unparseable judge reply',
    costUsd: response.usage.costUsd,
  };
}

/** Mean judge score over a turn's proposals; null when disabled or no proposals. */
export async function judgeProposals(
  config: JudgeConfig | null,
  items: JudgeItem[],
): Promise<{ score: number | null; costUsd: number }> {
  if (!config || items.length === 0) return { score: null, costUsd: 0 };
  const scores: number[] = [];
  let costUsd = 0;
  for (const item of items) {
    const result = await judgeItem(config, item);
    costUsd += result.costUsd;
    if (result.score !== null) scores.push(result.score);
  }
  return { score: scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : null, costUsd };
}

export function loadJudgeLabels(file: string = JUDGE_LABELS_PATH): JudgeLabel[] {
  if (!existsSync(file)) return [];
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as JudgeLabelFile;
  if (!parsed || !Array.isArray(parsed.labels)) throw new Error(`${file}: expected {"version":1,"labels":[...]}`);
  for (const label of parsed.labels) {
    if (!Number.isInteger(label.label) || label.label < 1 || label.label > 5) {
      throw new Error(`${file}: label ${label.id} must be an integer 1-5`);
    }
  }
  return parsed.labels;
}

export type Agreement = { n: number; exact: number; withinOne: number };

/** Agreement between judge and human scores. `withinOne` is the headline number (rate of |diff| <= 1). */
export function computeAgreement(pairs: Array<{ human: number; judge: number | null }>): Agreement | null {
  const scored = pairs.filter((pair): pair is { human: number; judge: number } => pair.judge !== null);
  if (scored.length === 0) return null;
  const exact = scored.filter((p) => p.human === p.judge).length / scored.length;
  const withinOne = scored.filter((p) => Math.abs(p.human - p.judge) <= 1).length / scored.length;
  return { n: scored.length, exact, withinOne };
}

export async function measureJudgeAgreement(
  config: JudgeConfig | null,
  labels: JudgeLabel[],
): Promise<{ agreement: Agreement | null; costUsd: number }> {
  if (!config || labels.length === 0) return { agreement: null, costUsd: 0 };
  const pairs: Array<{ human: number; judge: number | null }> = [];
  let costUsd = 0;
  for (const label of labels) {
    const result = await judgeItem(config, label.item);
    costUsd += result.costUsd;
    pairs.push({ human: label.label, judge: result.score });
  }
  return { agreement: computeAgreement(pairs), costUsd };
}
