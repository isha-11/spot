import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROBES_DIR, UsageError, loadCases, loadProbeCases, parseArgs, runIntentEval, type CliOptions } from '../eval/intent/cli';
import type { CompleteRequest, CompleteResponse } from '../lib/llm/types';

const CASES = join(__dirname, '..', 'eval', 'intent', 'cases');
const MODEL = 'openai/gpt-4o-mini';

function tmp(): string {
  return mkdtempSync(join(tmpdir(), 'intent-check-'));
}

/** Synthetic probe built from a dev case shape under a probe id. Not real probe data. */
function writeProbe(dir: string, id: string, fileName = `${id}.json`, bodyId = id): void {
  const base = JSON.parse(readFileSync(join(CASES, 'c001.json'), 'utf8')) as { id: string; pairId?: string };
  delete base.pairId;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, fileName), JSON.stringify({ ...base, id: bodyId }));
}

function probesDir(ids = ['probe-alpha', 'p-beta']): string {
  const d = join(tmp(), 'cases');
  for (const id of ids) writeProbe(d, id);
  return d;
}

function opts(over: Partial<CliOptions> = {}): CliOptions {
  const results = tmp();
  return {
    suite: 'probes', live: false, runs: 1, model: null, costCapUsd: 1, out: null,
    traceDir: null, casesDir: tmp(), resultsDir: results, confirmSealedOnce: false, probesDir: probesDir(), ...over,
  };
}

const noModel = async (): Promise<CompleteResponse> => {
  throw new Error('no model call expected');
};

describe('probes suite arguments', () => {
  it('accepts --suite probes and nothing else new', () => {
    expect(parseArgs(['--suite', 'probes']).suite).toBe('probes');
    expect(() => parseArgs(['--suite', 'other'])).toThrow(UsageError);
  });
  it('refuses a cases directory override for probes, in either order', () => {
    expect(() => parseArgs(['--suite', 'probes', '--cases-dir', '/x'])).toThrow(/cases-dir/);
    expect(() => parseArgs(['--cases-dir', '/x', '--suite', 'probes'])).toThrow(/cases-dir/);
  });
  it('keeps dev defaults and the sealed gates unchanged', () => {
    expect(parseArgs([]).suite).toBe('dev');
    expect(() => parseArgs(['--suite', 'sealed'])).toThrow(/--live/);
    expect(parseArgs(['--cases-dir', '/x']).casesDir).toBe('/x');
  });
  it('has no CLI flag to set the probes directory', () => {
    expect(() => parseArgs(['--suite', 'probes', '--probes-dir', '/x'])).toThrow(UsageError);
  });
});

describe('loadProbeCases', () => {
  it('loads probe- and p- prefixed files only', () => {
    const { cases, sha256 } = loadProbeCases(probesDir());
    expect(cases.map((c) => c.id).sort()).toEqual(['p-beta', 'probe-alpha']);
    expect(sha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it('rejects cNNN ids and other names, even if present in the directory', () => {
    for (const id of ['c004', 'c001', 'dev-x', 'sealed']) {
      const d = probesDir();
      writeProbe(d, id);
      expect(() => loadProbeCases(d)).toThrow(UsageError);
    }
  });
  it('rejects a body id that differs from the file name', () => {
    const d = probesDir();
    writeProbe(d, 'p-x', 'p-x.json', 'c004');
    expect(() => loadProbeCases(d)).toThrow(/holds id/);
  });
  it('rejects symlinks, missing and empty directories', () => {
    const d = probesDir();
    symlinkSync(join(CASES, 'c004.json'), join(d, 'p-link.json'));
    expect(() => loadProbeCases(d)).toThrow(UsageError);
    expect(() => loadProbeCases(join(tmp(), 'nope'))).toThrow(UsageError);
    const empty = tmp();
    expect(() => loadProbeCases(empty)).toThrow(/no probe cases/);
  });
  it('is the only path for the probes suite in loadCases and never reads sealed ids', () => {
    expect(loadCases('probes', probesDir()).cases).toHaveLength(2);
    expect(PROBES_DIR.endsWith(join('eval', 'intent', 'probes', 'cases'))).toBe(true);
  });
});

describe('offline probes run', () => {
  it('scores baselines, reports suite probes, omits per-query content, writes a distinct path', async () => {
    const o = opts();
    const r = await runIntentEval(o, { complete: noModel });
    expect(r.suite).toBe('probes');
    expect(r.caseCount).toBe(2);
    expect(r.cases).toBeNull();
    expect(Object.keys(r.summary.systems).sort()).toEqual(['dictionary', 'threshold']);
    expect(r.command).toBe('npx tsx eval/intent/cli.ts --suite probes');
    expect(readdirSync(o.resultsDir)).toEqual(['probes.json']);
    expect(existsSync(join(o.resultsDir, 'sealed.lock.json'))).toBe(false);
  });
  it('refuses to overwrite an existing probes report without --overwrite', async () => {
    const o = opts();
    await runIntentEval(o);
    await expect(runIntentEval(o)).rejects.toThrow(/already exists/);
    await expect(runIntentEval({ ...o, overwrite: true })).resolves.toBeTruthy();
  });
  it('never targets dev or sealed report files', async () => {
    for (const name of ['dev.json', 'dev-live.json', 'dev-live-grounded.json', 'sealed.json']) {
      const o = opts();
      await expect(runIntentEval({ ...o, out: join(o.resultsDir, name), overwrite: true })).rejects.toThrow(/dev or sealed/);
    }
  });
});

describe('live probes run with a mocked provider', () => {
  const excludeNone = async (req: CompleteRequest): Promise<CompleteResponse> => {
    const payload = JSON.parse(String(req.messages[1].content)) as { untrusted: { queries: Array<{ id: string }> } };
    const findings = payload.untrusted.queries.map((q) => ({ queryId: q.id, decision: 'keep', reason: 'Fine.', factIds: [q.id] }));
    return { content: JSON.stringify({ findings }), toolCalls: [], usage: { inputTokens: 1000, outputTokens: 200, costUsd: 0.001 } };
  };

  it('records suite, model, runs and cap in the command, keeps traces, leaves existing live reports alone', async () => {
    const o = opts({ live: true, model: MODEL, runs: 2, costCapUsd: 0.5, traceDir: join(tmp(), 'traces') });
    const devLive = join(o.resultsDir, 'dev-live.json');
    writeFileSync(devLive, 'previous');
    const r = await runIntentEval(o, { complete: excludeNone, clock: () => '2026-01-01T00:00:00.000Z' });
    expect(r.suite).toBe('probes');
    expect(r.cases).toBeNull();
    expect(r.command).toBe(`npx tsx eval/intent/cli.ts --suite probes --live --runs 2 --model ${MODEL} --cost-cap 0.5`);
    expect(readFileSync(devLive, 'utf8')).toBe('previous');
    expect(existsSync(join(o.resultsDir, 'probes-live.json'))).toBe(true);
    expect(existsSync(join(o.resultsDir, 'sealed.lock.json'))).toBe(false);
    expect(readdirSync(o.traceDir!).some((f) => f.startsWith('spot-probe-alpha-r1'))).toBe(true);
    expect(r.spend.spentUsd).toBeGreaterThan(0);
  });
  it('records the resolved model in the command when none is passed', async () => {
    const o = opts({ live: true, model: null });
    const r = await runIntentEval(o, { complete: excludeNone });
    expect(r.command).toContain(`--model ${r.model}`);
  });
  it('still enforces the cost cap', async () => {
    const o = opts({ live: true, model: MODEL, costCapUsd: 0.0000001 });
    const r = await runIntentEval(o, { complete: excludeNone });
    expect(r.spend.capHit).toBe(true);
  });
});
