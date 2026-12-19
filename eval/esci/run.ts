import { open, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { dictionaryBaseline } from '../intent/baselines';
import type { Decision, Finding, IntentInput } from '../../lib/intent/contracts';
import { guardFindings } from '../../lib/intent/guard';
import { interpret } from '../../lib/intent/interpret';
import { reviewFindings } from '../../lib/intent/review';
import { computeCostUsd, priceForModel } from '../../lib/llm/pricing';
import type { CompleteRequest, CompleteResponse } from '../../lib/llm/types';

export const MODEL = 'deepseek/deepseek-v4.1-flash';
export const EXPECTED_ROWS = 500;
export const MAX_QUERY_CHARS = 200;
export const MAX_TITLE_CHARS = 400;
export const MAX_ID_CHARS = 128;
export const SYSTEMS = ['dictionary', 'overlap', 'raw', 'guided', 'spot'] as const;
export type System = (typeof SYSTEMS)[number];

export type Sample = { id: string; query: string; title: string };
export type Prediction = {
  id: string;
  system: System;
  decision: Decision | null;
  costUsd: number;
  latencyMs: number;
};

export const BUSINESS_FACT = 'This shop sells only the product shown in its ad and on its product page.';
export const AS_OF = '2026-01-01';

const OUTPUT_RESERVE_TOKENS = 4000;
const VERIFY_PROMPT_BYTES = 6000;
const MAX_CONSECUTIVE_FAILED_ROWS = 10;

export class CapError extends Error {
  constructor() {
    super('cost cap reached');
    this.name = 'CapError';
  }
}

// ---------------------------------------------------------------- samples

const normalized = (s: string): boolean => s === s.trim().replace(/\s+/g, ' ');
const casefold = (s: string): string => s.normalize('NFKC').toLowerCase();

/** Throws with line numbers and reasons only, never row contents. */
export function parseSamples(text: string): Sample[] {
  const lines = text.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  if (lines.length !== EXPECTED_ROWS) throw new Error(`samples: expected ${EXPECTED_ROWS} rows, got ${lines.length}`);
  const ids = new Set<string>();
  const queries = new Set<string>();
  const out: Sample[] = [];
  lines.forEach((line, i) => {
    const n = i + 1;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      throw new Error(`samples line ${n}: not valid JSON`);
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`samples line ${n}: not an object`);
    const keys = Object.keys(raw).sort().join(',');
    if (keys !== 'id,query,title') throw new Error(`samples line ${n}: keys must be exactly id, query, title`);
    const { id, query, title } = raw as Record<string, unknown>;
    if (typeof id !== 'string' || typeof query !== 'string' || typeof title !== 'string') {
      throw new Error(`samples line ${n}: id, query and title must be strings`);
    }
    if (!id || id.length > MAX_ID_CHARS) throw new Error(`samples line ${n}: bad id length`);
    if (!query || query.length > MAX_QUERY_CHARS) throw new Error(`samples line ${n}: bad query length`);
    if (!title || title.length > MAX_TITLE_CHARS) throw new Error(`samples line ${n}: bad title length`);
    if (!normalized(query)) throw new Error(`samples line ${n}: query whitespace not normalized`);
    if (!normalized(title)) throw new Error(`samples line ${n}: title whitespace not normalized`);
    if (ids.has(id)) throw new Error(`samples line ${n}: duplicate id`);
    const folded = casefold(query);
    if (queries.has(folded)) throw new Error(`samples line ${n}: duplicate query`);
    ids.add(id);
    queries.add(folded);
    out.push({ id, query, title });
  });
  return out;
}

// ---------------------------------------------------------------- inputs and baselines

export function buildInput(sample: Sample): IntentInput {
  return {
    business: {
      id: 'business',
      version: 1,
      name: 'Single-product shop',
      salesCycleDays: 7,
      facts: [{ id: 'fact', text: BUSINESS_FACT }],
    },
    asOf: AS_OF,
    queries: [
      {
        id: 'query',
        text: sample.query,
        adGroupId: 'adgroup',
        adId: 'ad',
        clicks: 1,
        costCents: 100,
        qualifiedLeads: 0,
        daysObserved: 30,
      },
    ],
    ads: [{ id: 'ad', headline: sample.title, description: '', pageId: 'page' }],
    pages: [{ id: 'page', title: sample.title, body: '' }],
  };
}

function tokenSet(s: string): Set<string> {
  return new Set(s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
}

/** Keep when at least half of the unique query tokens appear in the title; investigate on an empty query. */
export function overlapBaseline(query: string, title: string): Decision {
  const q = tokenSet(query);
  if (q.size === 0) return 'investigate';
  const t = tokenSet(title);
  let hit = 0;
  for (const tok of q) if (t.has(tok)) hit++;
  return hit / q.size >= 0.5 ? 'keep' : 'exclude';
}

// ---------------------------------------------------------------- budget

export class Budget {
  committed = 0;
  reserved = 0;
  stopped: string | null = null;
  constructor(readonly cap: number) {}

  tryReserve(amount: number): boolean {
    if (this.stopped) return false;
    if (this.committed + this.reserved + amount > this.cap) {
      this.stop('cost cap reached');
      return false;
    }
    this.reserved += amount;
    return true;
  }

  release(amount: number): void {
    this.reserved = Math.max(0, this.reserved - amount);
  }

  settle(reservedAmount: number, charge: number): void {
    this.release(reservedAmount);
    this.committed += charge;
    if (this.committed >= this.cap) this.stop('cost cap reached');
  }

  stop(reason: string): void {
    if (!this.stopped) this.stopped = reason;
  }
}

const bytes = (s: string): number => Buffer.byteLength(s, 'utf8');

function requestBytes(req: CompleteRequest): number {
  return bytes(JSON.stringify(req.messages));
}

export function estimateCost(model: string, inputBytes: number): number {
  return computeCostUsd(model, inputBytes, OUTPUT_RESERVE_TOKENS);
}

function actualCost(model: string, req: CompleteRequest, res: CompleteResponse): number {
  const u = (res?.usage ?? {}) as Partial<CompleteResponse['usage']>;
  const num = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0);
  const content = typeof res?.content === 'string' ? res.content : '';
  const inTok = Math.max(num(u.inputTokens), Math.ceil(requestBytes(req) / 4));
  const outTok = Math.max(num(u.outputTokens), Math.ceil(bytes(content) / 4));
  return Math.max(num(u.costUsd), computeCostUsd(model, inTok, outTok));
}

type Hold = { amount: number };
type Acc = { cost: number; failed: boolean; capped: boolean };
type CompleteFn = (req: CompleteRequest) => Promise<CompleteResponse>;

/** Preflights every call against the cap, charges failures at the reserved estimate, and tallies cost per system. */
function meter(complete: CompleteFn, budget: Budget, model: string, acc: Acc, hold?: Hold): CompleteFn {
  return async (req) => {
    const est = estimateCost(model, requestBytes(req));
    let reservedAmount: number;
    if (hold && hold.amount >= est) {
      reservedAmount = hold.amount;
      hold.amount = 0;
    } else {
      if (hold && hold.amount > 0) {
        budget.release(hold.amount);
        hold.amount = 0;
      }
      if (!budget.tryReserve(est)) {
        acc.capped = true;
        throw new CapError();
      }
      reservedAmount = est;
    }
    let res: CompleteResponse;
    try {
      res = await complete(req);
    } catch (error) {
      budget.settle(reservedAmount, est);
      acc.cost += est;
      acc.failed = true;
      throw error;
    }
    const charge = actualCost(model, req, res);
    budget.settle(reservedAmount, charge);
    acc.cost += charge;
    return res;
  };
}

// ---------------------------------------------------------------- one row

type Clock = () => number;
type Emit = (p: Prediction) => Promise<void>;

function decisionOf(findings: Finding[] | undefined): Decision | null {
  return findings && findings.length === 1 ? findings[0]!.decision : null;
}

/** Returns true when any model call for the row failed or produced no usable decision. */
async function runRow(
  sample: Sample,
  complete: CompleteFn,
  budget: Budget,
  model: string,
  now: Clock,
  emit: Emit,
): Promise<boolean> {
  const input = buildInput(sample);
  let rowFailed = false;

  let t = now();
  const dict = decisionOf(dictionaryBaseline(input));
  await emit({ id: sample.id, system: 'dictionary', decision: dict, costUsd: 0, latencyMs: now() - t });
  t = now();
  await emit({ id: sample.id, system: 'overlap', decision: overlapBaseline(sample.query, sample.title), costUsd: 0, latencyMs: now() - t });

  if (budget.stopped) return rowFailed;

  // raw
  {
    const acc: Acc = { cost: 0, failed: false, capped: false };
    const start = now();
    let decision: Decision | null = null;
    try {
      const r = await interpret(input, { mode: 'raw', model, complete: meter(complete, budget, model, acc) });
      decision = r.error ? null : decisionOf(r.findings);
    } catch {
      decision = null;
    }
    if (!acc.capped) {
      if (acc.failed || decision === null) rowFailed = true;
      await emit({ id: sample.id, system: 'raw', decision, costUsd: acc.cost, latencyMs: now() - start });
    }
  }

  if (budget.stopped) return rowFailed;

  // spot primary (guided) then review (spot)
  const verifyEst = estimateCost(model, bytes(JSON.stringify(input)) + VERIFY_PROMPT_BYTES);
  const hold: Hold = { amount: 0 };
  if (!budget.tryReserve(verifyEst)) return rowFailed;
  hold.amount = verifyEst;
  try {
    const primaryAcc: Acc = { cost: 0, failed: false, capped: false };
    const start = now();
    let primary: Awaited<ReturnType<typeof interpret>> | null = null;
    try {
      primary = await interpret(input, { mode: 'spot', model, complete: meter(complete, budget, model, primaryAcc) });
    } catch {
      primary = null;
    }
    if (primaryAcc.capped) return rowFailed;
    const primaryMs = now() - start;
    const guidedDecision = primary && !primary.error ? decisionOf(primary.findings) : null;
    if (primaryAcc.failed || guidedDecision === null) rowFailed = true;
    await emit({ id: sample.id, system: 'guided', decision: guidedDecision, costUsd: primaryAcc.cost, latencyMs: primaryMs });

    let finalDecision: Decision | null = null;
    const verifyAcc: Acc = { cost: 0, failed: false, capped: false };
    const reviewStart = now();
    if (guidedDecision !== null && primary) {
      try {
        const reviewed = await reviewFindings(input, primary.findings, [], {
          model,
          complete: meter(complete, budget, model, verifyAcc, hold),
        });
        finalDecision = decisionOf(reviewed.findings);
      } catch {
        // Same fallback as the runtime: guard without verification.
        finalDecision = decisionOf(guardFindings(input, primary.findings, []).findings);
      }
    }
    await emit({
      id: sample.id,
      system: 'spot',
      decision: finalDecision,
      costUsd: primaryAcc.cost + verifyAcc.cost,
      latencyMs: primaryMs + (now() - reviewStart),
    });
  } finally {
    budget.release(hold.amount);
    hold.amount = 0;
  }
  return rowFailed;
}

// ---------------------------------------------------------------- run

export type RunOptions = {
  samples: Sample[];
  concurrency: number;
  costCap: number;
  model?: string;
  complete: CompleteFn;
  emit: Emit;
  now?: Clock;
  log?: (message: string) => void;
};

export type RunSummary = { rowsStarted: number; costUsd: number; stopped: string | null };

export async function runAll(options: RunOptions): Promise<RunSummary> {
  const model = options.model ?? MODEL;
  const now = options.now ?? (() => performance.now());
  const budget = new Budget(options.costCap);
  const { samples } = options;
  let next = 0;
  let done = 0;
  let consecutiveFailed = 0;

  const worker = async (): Promise<void> => {
    while (!budget.stopped && next < samples.length) {
      const sample = samples[next++]!;
      let failed: boolean;
      try {
        failed = await runRow(sample, options.complete, budget, model, now, options.emit);
      } catch (error) {
        budget.stop('internal error');
        throw error;
      }
      done++;
      consecutiveFailed = failed ? consecutiveFailed + 1 : 0;
      if (consecutiveFailed >= MAX_CONSECUTIVE_FAILED_ROWS) budget.stop('too many consecutive failures');
      if (done % 25 === 0) options.log?.(`rows ${done}/${samples.length} cost $${budget.committed.toFixed(4)}`);
    }
  };

  const n = Math.min(options.concurrency, samples.length);
  const results = await Promise.allSettled(Array.from({ length: n }, () => worker()));
  const rejected = results.find((r) => r.status === 'rejected');
  if (rejected && rejected.status === 'rejected') throw rejected.reason;
  return { rowsStarted: next, costUsd: budget.committed, stopped: budget.stopped };
}

// ---------------------------------------------------------------- cli

export type CliArgs = { samples: string; predictions: string; live: boolean; costCap: number; concurrency: number };

export function parseArgs(argv: string[]): CliArgs {
  let samples = '';
  let predictions = '';
  let live = false;
  let costCap = 1;
  let concurrency = 8;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const value = (): string => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === '--samples') samples = value();
    else if (a === '--predictions') predictions = value();
    else if (a === '--live') live = true;
    else if (a === '--cost-cap') {
      const v = value();
      costCap = /^\d+(\.\d+)?$/.test(v) ? Number(v) : NaN;
      if (!Number.isFinite(costCap) || costCap <= 0) throw new Error('--cost-cap must be a positive number');
    } else if (a === '--concurrency') {
      const v = value();
      concurrency = /^\d+$/.test(v) ? Number(v) : NaN;
      if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 10) {
        throw new Error('--concurrency must be an integer from 1 to 10');
      }
    } else throw new Error(`unknown argument ${a}`);
  }
  if (!samples) throw new Error('--samples is required');
  if (!predictions) throw new Error('--predictions is required');
  if (resolve(samples) === resolve(predictions)) throw new Error('--samples and --predictions must differ');
  return { samples, predictions, live, costCap, concurrency };
}

export async function main(argv: string[]): Promise<number> {
  let args: CliArgs;
  let samples: Sample[];
  try {
    args = parseArgs(argv);
    samples = parseSamples(await readFile(args.samples, 'utf8'));
  } catch (error) {
    console.error((error as Error).message);
    return 1;
  }
  if (!args.live) {
    console.error(`validated ${samples.length} samples; pass --live to make paid model calls`);
    return 0;
  }

  await import('dotenv/config');
  const { resolveAgentRole } = await import('../../lib/llm/roles');
  const role = resolveAgentRole(process.env);
  if (role.kind !== 'openai-compatible' || !role.apiKey) {
    console.error('live run needs LLM_PROVIDER=openrouter and an API key in the environment');
    return 1;
  }
  if (!priceForModel(MODEL)) {
    console.error('no price known for the fixed model');
    return 1;
  }
  const { complete } = await import('../../lib/llm');

  let handle;
  try {
    handle = await open(args.predictions, 'wx');
  } catch {
    console.error('refusing to overwrite or create predictions file');
    return 1;
  }

  let queue: Promise<void> = Promise.resolve();
  const emit: Emit = (p) => {
    const line = `${JSON.stringify({ id: p.id, system: p.system, decision: p.decision, costUsd: p.costUsd, latencyMs: p.latencyMs })}\n`;
    queue = queue.then(() => handle.appendFile(line));
    return queue;
  };

  let code = 0;
  try {
    const summary = await runAll({
      samples,
      concurrency: args.concurrency,
      costCap: args.costCap,
      complete: (req) => complete(req),
      emit,
      log: (m) => console.error(m),
    });
    console.error(`rows started ${summary.rowsStarted}/${samples.length} cost $${summary.costUsd.toFixed(4)}`);
    if (summary.stopped) {
      console.error(`stopped early: ${summary.stopped}`);
      code = 2;
    }
  } catch {
    console.error('run aborted on an internal error');
    code = 1;
  } finally {
    await queue.catch(() => undefined);
    await handle.close();
  }
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
