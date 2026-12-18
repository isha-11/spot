import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { closeDb, query } from '../lib/db';
import { runMigrations } from '../db/migrate';
import { getProvider, isKnownModel, setFakeScript, type FakeStep } from '../lib/llm';
import { resolveModel } from '../worker/runner';
import { aggregate, formatAggregate, type RunRecord } from './aggregate';
import { loadCases } from './cases';
import { judgeProposals, loadJudgeLabels, measureJudgeAgreement, resolveJudgeConfig } from './judge';
import { connectMock } from './mock';
import { runCase, totalSpendUsd } from './run';
import { computeConsistency } from './score';
import { RESULTS_DIR } from './trace';
import type { EvalCase } from './types';

export type CliArgs = {
  suite: 'dev' | 'heldout';
  version: 'v0' | 'v1';
  runs: number;
  model?: string;
  out?: string;
  noDb: boolean;
  fakeScript?: string;
  allowHeldoutRerun: boolean;
  allowUnpriced: boolean;
  only?: string[];
};

export function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { suite: 'dev', version: 'v1', runs: 1, noDb: false, allowHeldoutRerun: false, allowUnpriced: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]!;
    const next = () => {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value`);
      i += 1;
      return value;
    };
    if (flag === '--suite') {
      const v = next();
      if (v !== 'dev' && v !== 'heldout') throw new Error('--suite must be dev or heldout');
      args.suite = v;
    } else if (flag === '--version') {
      const v = next();
      if (v !== 'v0' && v !== 'v1') throw new Error('--version must be v0 or v1');
      args.version = v;
    } else if (flag === '--runs') {
      const n = Number(next());
      if (!Number.isInteger(n) || n < 1) throw new Error('--runs must be a positive integer');
      args.runs = n;
    } else if (flag === '--model') args.model = next();
    else if (flag === '--out') args.out = next();
    else if (flag === '--only') args.only = next().split(',').map((s) => s.trim()).filter(Boolean);
    else if (flag === '--fake-script') args.fakeScript = next();
    else if (flag === '--no-db') args.noDb = true;
    else if (flag === '--allow-heldout-rerun') args.allowHeldoutRerun = true;
    else if (flag === '--allow-unpriced') args.allowUnpriced = true;
    else throw new Error(`unknown flag ${flag}`);
  }
  if (args.suite === 'heldout' && args.runs > 1) {
    throw new Error('held-out runs once per version: --runs must be 1 for --suite heldout');
  }
  return args;
}

/** Models that would be costed at 0 under a spend cap: unpriced and not ':free'. */
export function unpricedModels(
  agentModel: string,
  env: Record<string, string | undefined> = process.env,
): string[] {
  if (!(env.SPEND_CAP_USD ?? '').trim()) return [];
  const models = [agentModel];
  const judge = (env.JUDGE_MODEL ?? '').trim();
  if (judge) models.push(judge);
  return [...new Set(models)].filter((m) => !isKnownModel(m));
}

function envNumber(name: string, fallback: number): number {
  const raw = (process.env[name] ?? '').trim();
  const parsed = Number(raw);
  return raw && Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

export async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  const spendCap = envNumber('SPEND_CAP_USD', 20);
  const runCap = envNumber('RUN_CAP_USD', 2);
  const provider = getProvider();
  const model = resolveModel(args.model);

  const unpriced = unpricedModels(model);
  if (unpriced.length > 0 && !args.allowUnpriced) {
    console.error(
      `SPEND_CAP_USD is set but no price is known for: ${unpriced.join(', ')}. Spend would be counted as $0, so the cap cannot protect you. Add the model to lib/llm/pricing.ts, use a ':free' model, or pass --allow-unpriced.`,
    );
    return 2;
  }

  let cases: EvalCase[] = loadCases(args.suite);
  if (args.only) cases = cases.filter((c) => args.only!.includes(c.id));
  if (cases.length === 0) {
    console.error(
      args.suite === 'heldout'
        ? 'no held-out cases: put blind-authored *.json files in eval/cases/heldout (see its README)'
        : 'no cases selected',
    );
    return 2;
  }

  if (provider === 'fake') {
    console.warn('LLM_PROVIDER=fake: this exercises the pipeline only. Scores are not a measurement of any model.');
  }
  if (args.fakeScript) {
    const { readFileSync } = await import('node:fs');
    setFakeScript(JSON.parse(readFileSync(args.fakeScript, 'utf8')) as FakeStep[]);
  }

  if (!args.noDb) await runMigrations();

  if (args.suite === 'heldout' && !args.noDb && !args.allowHeldoutRerun) {
    const existing = await query<{ n: string }>(
      `SELECT count(*) AS n FROM eval_runs WHERE suite = 'heldout' AND agent_version = $1 AND model = $2`,
      [args.version, model],
    );
    if (Number(existing.rows[0]?.n ?? 0) > 0) {
      console.error(`held-out already run for ${args.version} / ${model}. Held-out runs once. Pass --allow-heldout-rerun only for a pipeline bug.`);
      return 2;
    }
  }

  const spentBefore = args.noDb ? 0 : await totalSpendUsd();
  if (spentBefore >= spendCap) {
    console.error(`SPEND_CAP_USD ${spendCap} reached (spent $${spentBefore.toFixed(4)} in eval_runs). Refusing to start.`);
    return 3;
  }

  const mock = await connectMock();
  const judgeConfig = resolveJudgeConfig();
  const records: RunRecord[] = [];
  let spent = spentBefore;
  let exitCode = 0;
  const startedAt = new Date().toISOString();

  try {
    let judgeAgreement: number | null = null;
    if (judgeConfig) {
      const measured = await measureJudgeAgreement(judgeConfig, loadJudgeLabels());
      judgeAgreement = measured.agreement?.withinOne ?? null;
      spent += measured.costUsd;
      console.log(`judge ${judgeConfig.model}: agreement ${judgeAgreement === null ? 'n/a (no hand labels)' : `${(judgeAgreement * 100).toFixed(0)}%`}`);
    } else {
      console.log('judge disabled (set JUDGE_MODEL and a provider key to enable); judge scores are null');
    }

    outer: for (const evalCase of cases) {
      const caseRecords: RunRecord[] = [];
      const caseNormalized = [];
      for (let runIndex = 0; runIndex < args.runs; runIndex += 1) {
        if (spent >= spendCap) {
          console.error(`SPEND_CAP_USD ${spendCap} reached ($${spent.toFixed(4)}). Stopping before ${evalCase.id} run ${runIndex}.`);
          exitCode = 3;
          break outer;
        }
        const outcome = await runCase({
          evalCase,
          version: args.version,
          model,
          runIndex,
          mockAds: mock.client,
          runCapUsd: runCap,
        });
        const judged = await judgeProposals(
          judgeConfig,
          outcome.proposals.map((p) => ({ type: p.type, target: p.target as Record<string, unknown>, reason: p.reason, evidence: p.evidence })),
        );
        outcome.scores.judge = judged.score;
        outcome.scores.judgeAgreement = judgeAgreement;
        const cost = outcome.costUsd + judged.costUsd;
        spent += cost;

        const record: RunRecord = {
          id: outcome.runId,
          caseId: evalCase.id,
          suite: args.suite,
          agentVersion: args.version,
          model,
          runIndex,
          traps: evalCase.traps,
          scores: outcome.scores,
          detail: outcome.detail,
          cost,
          latencyMs: outcome.latencyMs,
          tracePath: path.relative(path.join(RESULTS_DIR, '..', '..'), outcome.tracePath),
        };
        caseRecords.push(record);
        caseNormalized.push(outcome.normalized);
        if (!args.noDb) {
          await query(
            `INSERT INTO eval_runs (id, agent_version, model, case_id, suite, run_index, scores, cost, latency_ms, trace_path)
             VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)`,
            [record.id, args.version, model, evalCase.id, args.suite, runIndex, JSON.stringify(record.scores), cost, Math.round(outcome.latencyMs), record.tracePath],
          );
        }
        const flag = outcome.scores.failures.length > 0 ? ` failures=${outcome.scores.failures.length}` : '';
        console.log(`${evalCase.id} run ${runIndex + 1}/${args.runs}: ${outcome.proposals.length} proposals, $${cost.toFixed(4)}, ${(outcome.latencyMs / 1000).toFixed(1)}s${flag}`);
      }
      const consistency = computeConsistency(caseNormalized);
      for (const record of caseRecords) {
        record.scores.consistency = consistency;
        if (!args.noDb) {
          await query('UPDATE eval_runs SET scores = $2::jsonb WHERE id = $1', [record.id, JSON.stringify(record.scores)]);
        }
      }
      records.push(...caseRecords);
    }
  } finally {
    await mock.close();
  }

  const summary = aggregate(records);
  const result = { startedAt, finishedAt: new Date().toISOString(), args, provider, model, spendCapUsd: spendCap, runCapUsd: runCap, summary, runs: records };
  await mkdir(RESULTS_DIR, { recursive: true });
  const outPath = args.out ? path.resolve(args.out) : path.join(RESULTS_DIR, `${stamp()}.json`);
  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, JSON.stringify(result, null, 2));
  await writeFile(path.join(RESULTS_DIR, 'latest.json'), JSON.stringify(result, null, 2));
  for (const a of summary) console.log(formatAggregate(a));
  console.log(`results: ${outPath}`);
  return exitCode;
}

const invokedDirectly = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;
if (invokedDirectly) {
  main(process.argv.slice(2))
    .then(async (code) => {
      await closeDb();
      process.exit(code);
    })
    .catch(async (error) => {
      console.error(error instanceof Error ? error.message : error);
      await closeDb();
      process.exit(1);
    });
}
