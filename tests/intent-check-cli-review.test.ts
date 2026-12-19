import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompleteRequest, CompleteResponse } from '../lib/llm/types';
import type { Finding } from '../lib/intent/contracts';

const reviewImpl = vi.fn();
vi.mock('../lib/intent/review', () => ({ reviewFindings: (...a: unknown[]) => reviewImpl(...a) }));

import { runIntentEval, formatConsole, type CliOptions } from '../eval/intent/cli';

const CASES = join(__dirname, '..', 'eval', 'intent', 'cases');
const MODEL = 'openai/gpt-4o-mini';
const tmp = () => mkdtempSync(join(tmpdir(), 'intent-check-review-'));

/** Synthetic probe fixtures only, copied from a dev case shape. */
function fixtures(ids = ['probe-one', 'probe-two']): string {
  const d = join(tmp(), 'cases');
  mkdirSync(d, { recursive: true });
  const base = JSON.parse(readFileSync(join(CASES, 'c001.json'), 'utf8')) as Record<string, unknown>;
  delete base.pairId;
  for (const id of ids) writeFileSync(join(d, `${id}.json`), JSON.stringify({ ...base, id }));
  return d;
}

function opts(over: Partial<CliOptions> = {}): CliOptions {
  const results = tmp();
  return {
    suite: 'probes', live: true, runs: 1, model: MODEL, costCapUsd: 1, out: null, traceDir: join(tmp(), 'tr'),
    casesDir: tmp(), resultsDir: results, confirmSealedOnce: false, probesDir: fixtures(), ...over,
  };
}

const usage = { inputTokens: 1000, outputTokens: 200, costUsd: 0.01 };
const primary = async (req: CompleteRequest): Promise<CompleteResponse> => {
  const payload = JSON.parse(String(req.messages[1].content)) as { untrusted: { queries: Array<{ id: string }> } };
  const findings = payload.untrusted.queries.map((q) => ({ queryId: q.id, decision: 'keep', reason: 'Fine.', factIds: [q.id] }));
  return { content: JSON.stringify({ findings }), toolCalls: [], usage };
};
const verifierRequest: CompleteRequest = { model: MODEL, step: 2, temperature: 0, messages: [{ role: 'system', content: 'v' }, { role: 'user', content: 'u' }] };

function guardResult(extra: Record<string, unknown> = {}) {
  return { findings: [] as Finding[], blocked: [], interventions: [], redactedQueryIds: [], verificationCandidates: [] as Finding[], verified: [], ...extra };
}
const cand = (queryId: string) => ({ queryId, decision: 'exclude', reason: 'r', factIds: [] }) as Finding;

beforeEach(() => {
  reviewImpl.mockReset();
});

describe('live spot run through reviewFindings', () => {
  it('routes spot (not raw) through reviewFindings with the guarded complete, and aggregates telemetry', async () => {
    const calls: CompleteRequest[] = [];
    reviewImpl.mockImplementation(async (...a: any[]) => { const [, , existing, options] = a;
      expect(existing).toEqual([]);
      expect(options.model).toBe(MODEL);
      await options.complete(verifierRequest);
      return guardResult({ verificationCandidates: [cand('a'), cand('b')], verified: ['a'], redactedQueryIds: ['x'] });
    });
    const o = opts();
    const r = await runIntentEval(o, {
      complete: async (req) => {
        calls.push(req);
        return req.step === 2 ? { content: '{"results":[]}', toolCalls: [], usage } : primary(req);
      },
    });
    expect(reviewImpl).toHaveBeenCalledTimes(2);
    expect(r.verification).toEqual({ attempts: 2, candidates: 4, verified: 2, failures: 0, failureReasons: {}, redactedExplanations: 2 });
    expect(r.limitations.some((l) => l.includes('second, independent model call'))).toBe(true);
    expect(r.systems.find((s) => s.name === 'spot')!.description).toMatch(/optional model check/);
    expect(formatConsole(r)).toContain('verification: 2 attempt(s), 4 candidate(s), 2 verified');
    // llm-raw: 2 primary calls; spot: 2 primary + 2 verifier
    expect(calls).toHaveLength(6);
    const spot = r.summary.systems.spot.telemetry.totalCostUsd;
    const raw = r.summary.systems['llm-raw'].telemetry.totalCostUsd;
    expect(spot).toBeCloseTo(raw * 2, 6);
    expect(r.spend.spentUsd).toBeGreaterThan(0.05 - 1e-9);
  });

  it('keeps the primary call in the trace and the verifier call in a separate file', async () => {
    reviewImpl.mockImplementation(async (...a: any[]) => { const options = a[3];
      await options.complete(verifierRequest);
      return guardResult({ verificationCandidates: [cand('a')], verified: ['a'] });
    });
    const o = opts();
    await runIntentEval(o, { complete: async (req) => (req.step === 2 ? { content: 'v', toolCalls: [], usage } : primary(req)) });
    const files = readdirSync(o.traceDir!);
    expect(files).toContain('verify-probe-one-r0.json');
    const t = JSON.parse(readFileSync(join(o.traceDir!, 'spot-probe-one-r0.json'), 'utf8'));
    expect(t.request.step).not.toBe(2);
    expect(t.response.content).toContain('findings');
    expect(t.verified).toEqual(['a']);
    const v = JSON.parse(readFileSync(join(o.traceDir!, 'verify-probe-one-r0.json'), 'utf8'));
    expect(v.request.step).toBe(2);
    expect(v.candidateQueryIds).toEqual(['a']);
    expect(v.costUsd).toBeCloseTo(0.01, 6);
    expect(t.costUsd).toBeCloseTo(0.02, 6);
  });

  it('falls back to the plain guard on a provider failure, counts it, and still charges the primary call', async () => {
    reviewImpl.mockImplementation(async (...a: any[]) => { const options = a[3];
      await options.complete(verifierRequest);
      return guardResult();
    });
    const r = await runIntentEval(opts(), {
      complete: async (req) => {
        if (req.step === 2) throw new Error('secret provider text');
        return primary(req);
      },
    });
    expect(r.verification).toMatchObject({ attempts: 2, failures: 2, failureReasons: { 'provider error': 2 }, verified: 0 });
    expect(JSON.stringify(r)).not.toContain('secret provider text');
    expect(r.summary.systems.spot.telemetry.totalCostUsd).toBeGreaterThan(0);
  });

  it('counts a fixed verifier error code as a failure', async () => {
    reviewImpl.mockImplementation(async () => guardResult({ verificationCandidates: [cand('a')], verificationError: 'response does not match schema' }));
    const r = await runIntentEval(opts(), { complete: primary });
    expect(r.verification).toMatchObject({ attempts: 0, failures: 2, failureReasons: { 'response does not match schema': 2 } });
  });

  it('applies the cost cap to the verifier call and flags it', async () => {
    reviewImpl.mockImplementation(async (...a: any[]) => { const options = a[3];
      await options.complete(verifierRequest);
      return guardResult();
    });
    const o = opts({ probesDir: fixtures(['probe-one']), costCapUsd: 0.0001 });
    const r = await runIntentEval(o, { complete: primary });
    expect(r.spend.capHit).toBe(true);
    expect(r.spend.spentUsd).toBeLessThanOrEqual(0.0001);
  });

  it('is not used offline', async () => {
    const off = await runIntentEval(opts({ live: false, model: null, traceDir: null }), { complete: primary });
    expect(reviewImpl).not.toHaveBeenCalled();
    expect(off.verification).toBeNull();
  });
});
