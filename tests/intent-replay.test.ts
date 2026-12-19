import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEV_IDS, loadCases } from '../eval/intent/cli';
import { ReplayError, parseReplayArgs, replay, formatReplay } from '../eval/intent/replay-dev';
import type { Decision, Finding, IntentCase } from '../lib/intent/contracts';
import { guardFindings } from '../lib/intent/guard';

const CASES = join(__dirname, '..', 'eval', 'intent', 'cases');

type Fx = {
  dir: string;
  traceDir: string;
  reportPath: string;
  report: any;
  traces: Map<string, any>;
  cases: IntentCase[];
};

function payload(c: IntentCase): string {
  const ads = new Map(c.input.ads.map((x) => [x.id, x]));
  const pages = new Map(c.input.pages.map((x) => [x.id, x]));
  return JSON.stringify({
    trusted: { business: { name: c.input.business.name, salesCycleDays: c.input.business.salesCycleDays, facts: c.input.business.facts }, asOf: c.input.asOf },
    untrusted: {
      queries: c.input.queries.map((q) => {
        const ad = ads.get(q.adId);
        const page = ad ? pages.get(ad.pageId) : undefined;
        return {
          id: q.id, text: q.text, adId: q.adId, pageId: ad?.pageId, clicks: q.clicks, costCents: q.costCents, qualifiedLeads: q.qualifiedLeads,
          daysObserved: q.daysObserved, ad: ad && { headline: ad.headline, description: ad.description }, page: page && { title: page.title, body: page.body },
        };
      }),
    },
  });
}

/** Every query excluded by the "model", then the current guard, so a replay with the same guard changes nothing. */
function build(): Fx {
  const { cases, sha256 } = loadCases('dev', CASES);
  const dir = mkdtempSync(join(tmpdir(), 'intent-replay-'));
  const traceDir = join(dir, 'traces');
  mkdirSync(traceDir);
  const traces = new Map<string, any>();
  const reportCases = cases.map((c) => {
    const raw: Finding[] = c.input.queries.map((q) => ({ queryId: q.id, decision: 'exclude' as Decision, reason: 'not our business', factIds: [q.id] }));
    const final = guardFindings(c.input, raw).findings;
    traces.set(c.id, {
      system: 'spot', caseId: c.id, runIndex: 0, request: { messages: [{ role: 'system', content: 's' }, { role: 'user', content: payload(c) }] },
      raw, final, costUsd: 0, latencyMs: 0,
    });
    return {
      id: c.id,
      queries: c.input.queries.map((q) => ({
        id: q.id,
        expected: c.expected.find((e) => e.queryId === q.id)!.decision,
        predictions: { spot: [{ raw: 'exclude', final: final.find((f) => f.queryId === q.id)!.decision }] },
      })),
    };
  });
  const report = { suite: 'dev', live: true, runs: 1, benchmarkSha256: sha256, cases: reportCases };
  const fx: Fx = { dir, traceDir, reportPath: join(dir, 'report.json'), report, traces, cases };
  return fx;
}

function save(fx: Fx): void {
  writeFileSync(fx.reportPath, JSON.stringify(fx.report));
  for (const [id, t] of fx.traces) writeFileSync(join(fx.traceDir, `spot-${id}-r0.json`), JSON.stringify(t));
}

const run = (fx: Fx) => replay({ traceDir: fx.traceDir, reportPath: fx.reportPath, casesDir: CASES, json: false });

describe('dev guard replay', () => {
  it('replays every dev case and reports no change when the guard is unchanged', () => {
    const fx = build();
    save(fx);
    const r = run(fx);
    expect(r.slots).toBe(DEV_IDS.length);
    expect(r.replayedSlots).toBe(DEV_IDS.length);
    expect(r.changes).toEqual([]);
    expect(r.all).toEqual({ changed: 0, correct: 0, harmful: 0, wrongToWrong: 0 });
    expect(r.accuracy.original).toBe(r.accuracy.replayed);
    expect(r.guardChanges.original).toEqual(r.guardChanges.replayed);
    expect(formatReplay(r)).toContain('changed 0');
  });

  it('reports compact diagnostics and keeps existing fields', () => {
    const fx = build();
    save(fx);
    const r = run(fx);
    const nq = fx.cases.reduce((n, c) => n + c.input.queries.length, 0);
    const d = r.diagnostics;
    expect(d.totalQueryPredictions).toBe(nq);
    expect(d.skippedErrorPredictions).toBe(0);
    expect(d.replayedQueryPredictions).toBe(nq);
    expect(d.verificationCandidates.total).toBe(d.verificationCandidates.expectedExclude + d.verificationCandidates.expectedNotExclude);
    expect(d.redactedProse).toBeGreaterThanOrEqual(0);
    const n = Object.values(d.interventionsByCode).reduce((a, b) => a + b, 0);
    expect(n).toBeGreaterThanOrEqual(0);
    expect(Object.keys(r)).toEqual(expect.arrayContaining(['slots', 'replayedSlots', 'erroredSlots', 'changes', 'all', 'exclusions', 'accuracy', 'harmfulExclusions', 'guardChanges']));
    const text = formatReplay(r);
    expect(text).toContain('no step 2');
    expect(text).toContain('count as failures in the accuracy denominator');
    expect(text).toContain('verification candidates:');
    expect(text).toContain('interventions by code:');
  });

  it('counts errored original slots as skipped predictions', () => {
    const fx = build();
    const c = fx.cases[0];
    const t = fx.traces.get(c.id);
    t.error = 'boom';
    delete t.raw;
    delete t.final;
    for (const q of fx.report.cases[0].queries) q.predictions.spot[0] = { raw: null, final: null };
    save(fx);
    const r = run(fx);
    expect(r.erroredSlots).toBe(1);
    const nq = fx.cases.reduce((n, x) => n + x.input.queries.length, 0);
    let correct = 0;
    for (const x of fx.cases.slice(1)) {
      for (const f of fx.traces.get(x.id).final as Finding[]) if (f.decision === x.expected.find((e) => e.queryId === f.queryId)!.decision) correct++;
    }
    expect(r.accuracy.original).toBeCloseTo(correct / nq, 10);
    expect(r.accuracy.replayed).toBeCloseTo(correct / nq, 10);
    expect(r.diagnostics.skippedErrorPredictions).toBe(c.input.queries.length);
    expect(r.diagnostics.replayedQueryPredictions).toBe(r.diagnostics.totalQueryPredictions - c.input.queries.length);
  });

  it('scores a wholly errored repetition as failures and not as guard changes', () => {
    const fx = build();
    fx.report.runs = 2;
    for (const rc of fx.report.cases) for (const q of rc.queries) q.predictions.spot.push({ raw: null, final: null });
    save(fx);
    for (const [id, t] of fx.traces) writeFileSync(join(fx.traceDir, `spot-${id}-r1.json`), JSON.stringify({ system: 'spot', caseId: id, runIndex: 1, request: t.request, raw: null, final: null, error: 'boom' }));
    const one = (() => { const f = build(); save(f); return run(f); })();
    const r = run(fx);
    const nq = fx.cases.reduce((n, x) => n + x.input.queries.length, 0);
    expect(r.slots).toBe(2 * DEV_IDS.length);
    expect(r.erroredSlots).toBe(DEV_IDS.length);
    expect(r.diagnostics.skippedErrorPredictions).toBe(nq);
    expect(r.diagnostics.totalQueryPredictions).toBe(2 * nq);
    expect(r.accuracy.original).toBeCloseTo(one.accuracy.original! / 2, 10);
    expect(r.accuracy.replayed).toBeCloseTo(one.accuracy.replayed! / 2, 10);
    expect(r.guardChanges.original).toEqual(one.guardChanges.original);
    expect(r.guardChanges.replayed).toEqual(one.guardChanges.replayed);
    expect(r.diagnostics.interventionsByCode).toEqual(one.diagnostics.interventionsByCode);
  });

  it('lists a changed decision with case, query, run, expected and verdict', () => {
    const fx = build();
    const c = fx.cases[0];
    const q = c.input.queries[0];
    const t = fx.traces.get(c.id);
    const replayed = t.final.find((f: Finding) => f.queryId === q.id).decision as Decision;
    const expected = c.expected.find((e) => e.queryId === q.id)!.decision;
    const older: Decision = replayed === 'keep' ? 'wait' : 'keep';
    t.final.find((f: Finding) => f.queryId === q.id).decision = older;
    fx.report.cases[0].queries[0].predictions.spot[0].final = older;
    save(fx);
    const r = run(fx);
    expect(r.changes).toHaveLength(1);
    const ch = r.changes[0];
    expect(ch).toMatchObject({ caseId: c.id, queryId: q.id, runIndex: 0, original: older, replayed, expected });
    expect(ch.verdict).toBe(replayed === expected ? 'correct' : older === expected ? 'harmful' : 'wrongToWrong');
    expect(r.all.changed).toBe(1);
    expect(formatReplay(r)).toContain(`${c.id} / ${q.id}`);
  });

  it('reports guard codes only when the guard supplies them', () => {
    const fx = build();
    save(fx);
    const c = fx.cases[0];
    const hasField = 'interventions' in guardFindings(c.input, fx.traces.get(c.id).raw);
    expect(run(fx).guardChanges.codesReported).toBe(hasField);
  });

  describe('fails closed', () => {
    it('on a missing trace', () => {
      const fx = build();
      fx.traces.delete(fx.cases[3].id);
      save(fx);
      expect(() => run(fx)).toThrow(/missing trace/);
    });

    it('on a missing trace directory', () => {
      const fx = build();
      save(fx);
      expect(() => replay({ traceDir: join(fx.dir, 'nope'), reportPath: fx.reportPath, casesDir: CASES, json: false })).toThrow(ReplayError);
    });

    it('on the wrong suite', () => {
      const fx = build();
      fx.report.suite = 'sealed';
      save(fx);
      expect(() => run(fx)).toThrow(/wrong suite/);
    });

    it('on a non-live report', () => {
      const fx = build();
      fx.report.live = false;
      save(fx);
      expect(() => run(fx)).toThrow(/not a live run/);
    });

    it('on a benchmark hash mismatch', () => {
      const fx = build();
      fx.report.benchmarkSha256 = 'x';
      save(fx);
      expect(() => run(fx)).toThrow(/benchmark/);
    });

    it('on report case ids that are not the dev ids', () => {
      const fx = build();
      fx.report.cases.pop();
      save(fx);
      expect(() => run(fx)).toThrow(/dev ids/);
    });

    it('on a trace identity mismatch', () => {
      const fx = build();
      fx.traces.get(fx.cases[1].id).caseId = fx.cases[2].id;
      save(fx);
      expect(() => run(fx)).toThrow(/identity/);
    });

    it('on trace decisions that differ from the report', () => {
      const fx = build();
      const t = fx.traces.get(fx.cases[0].id);
      t.raw[0].decision = t.raw[0].decision === 'keep' ? 'wait' : 'keep';
      save(fx);
      expect(() => run(fx)).toThrow(/differ from report/);
    });

    it('on a trace whose request input differs from the case', () => {
      const fx = build();
      const t = fx.traces.get(fx.cases[0].id);
      const p = JSON.parse(t.request.messages[1].content);
      p.untrusted.queries[0].qualifiedLeads += 1;
      t.request.messages[1].content = JSON.stringify(p);
      save(fx);
      expect(() => run(fx)).toThrow(/model input differs/);
    });

    it.each([
      ['page body', (p: any) => { p.untrusted.queries[0].page.body += ' extra'; }],
      ['page title', (p: any) => { p.untrusted.queries[0].page.title += 'x'; }],
      ['ad headline', (p: any) => { p.untrusted.queries[0].ad.headline += 'x'; }],
      ['ad description', (p: any) => { p.untrusted.queries[0].ad.description += 'x'; }],
      ['pageId', (p: any) => { p.untrusted.queries[0].pageId = 'other'; }],
      ['salesCycleDays', (p: any) => { p.trusted.business.salesCycleDays += 1; }],
      ['daysObserved', (p: any) => { p.untrusted.queries[0].daysObserved += 1; }],
      ['business fact', (p: any) => { p.trusted.business.facts[0].text += 'x'; }],
      ['asOf', (p: any) => { p.trusted.asOf = '2000-01-01'; }],
    ])('on a tampered %s in the request payload', (_n, tamper) => {
      const fx = build();
      const t = fx.traces.get(fx.cases[0].id);
      const p = JSON.parse(t.request.messages[1].content);
      tamper(p);
      t.request.messages[1].content = JSON.stringify(p);
      save(fx);
      expect(() => run(fx)).toThrow(/model input differs/);
    });

    it('on a trace with no request payload', () => {
      const fx = build();
      delete fx.traces.get(fx.cases[0].id).request;
      save(fx);
      expect(() => run(fx)).toThrow(/request payload/);
    });
  });

  it('parses arguments and rejects bad ones', () => {
    expect(parseReplayArgs(['/tmp/t']).traceDir).toBe('/tmp/t');
    expect(() => parseReplayArgs([])).toThrow(ReplayError);
    expect(() => parseReplayArgs(['a', 'b'])).toThrow(/only one/);
    expect(() => parseReplayArgs(['a', '--live'])).toThrow(/unknown/);
    expect(() => parseReplayArgs(['a', '--report'])).toThrow(/needs a value/);
  });
});
