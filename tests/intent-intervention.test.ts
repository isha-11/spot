import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEV_IDS, REVIEW_FILE, buildReviewTemplate, runIntentEval, type CliOptions } from '../eval/intent/cli';
import { summarizeIntent, summarizeReportChanges, runChanges, type IntentRun } from '../eval/intent/score';
import type { Decision, Finding, IntentCase } from '../lib/intent/contracts';
import type { CompleteRequest, CompleteResponse } from '../lib/llm/types';

type Q = [id: string, text: string, cost: number, leads: number, expected: Decision];

function mk(id: string, qs: Q[]): IntentCase {
  return {
    id,
    category: 'context',
    input: {
      business: { id: 'b', version: 1, name: 'Acme', salesCycleDays: 30, facts: [{ id: 'f1', text: 'We sell boots' }] },
      asOf: '2026-01-31',
      queries: qs.map(([qid, text, costCents, qualifiedLeads]) => ({
        id: qid, text, adGroupId: 'g', adId: 'a1', clicks: 1, costCents, qualifiedLeads, daysObserved: 7,
      })),
      ads: [{ id: 'a1', headline: 'h', description: 'd', pageId: 'pg1' }],
      pages: [{ id: 'pg1', title: 't', body: 'b' }],
    },
    expected: qs.map(([qid, , , , decision]) => ({ queryId: qid, decision, why: `why ${qid}` })),
  };
}

const fd = (queryId: string, decision: Decision): Finding => ({
  queryId,
  decision,
  reason: `reason ${queryId}`,
  factIds: ['f1', queryId],
  ...(decision === 'investigate' ? { question: 'why?' } : {}),
});

const C = mk('C', [
  ['q1', 'boots', 100, 3, 'keep'], // protected, exclude -> keep: beneficial, verified
  ['q2', 'sandals', 100, 0, 'investigate'], // exclude -> investigate: beneficial, directional
  ['q3', 'socks', 100, 0, 'keep'], // keep -> investigate: harmful
  ['q4', 'hats', 100, 0, 'mismatch'], // exclude -> investigate: wrong to wrong
  ['q5', 'plain', 100, 0, 'exclude'], // unchanged
  ['q6', 'clogs', 100, 0, 'wait'], // exclude -> keep, no code: unattributed, wrong to wrong
]);
const raw = [fd('q1', 'exclude'), fd('q2', 'exclude'), fd('q3', 'keep'), fd('q4', 'exclude'), fd('q5', 'exclude'), fd('q6', 'exclude')];
const final = [fd('q1', 'keep'), fd('q2', 'investigate'), fd('q3', 'investigate'), fd('q4', 'investigate'), fd('q5', 'exclude'), fd('q6', 'keep')];

const run = (o: Partial<IntentRun> = {}): IntentRun => ({
  caseId: 'C', system: 'spot', runIndex: 0, raw, final, costUsd: 0.1, latencyMs: 10, ...o,
});

describe('intervention attribution', () => {
  const interventions = [
    { queryId: 'q1', code: 'protected_leads' },
    { queryId: 'q2', code: 'unsupported_exclusion' },
    { queryId: 'q3', code: 'unsupported_claim' },
    { queryId: 'q4', code: 'unsupported_exclusion' },
    { queryId: 'q5', code: 'collateral' },
  ];

  it('separates beneficial, harmful and wrong-to-wrong changes and ignores unchanged ones', () => {
    const iv = summarizeIntent([C], [run({ interventions })]).systems.spot.interventions;
    expect(iv).toMatchObject({ comparedSlots: 1, attributedSlots: 1, changed: 5, beneficial: 2, harmful: 1, wrongToWrong: 2 });
    expect(iv.orphanCodes).toBe(1); // collateral on unchanged q5
    expect(iv.attributedChanges).toBe(4);
    expect(iv.unattributedChanges).toBe(1);
  });

  it('only calls a change verified when the input proves the premise', () => {
    const iv = summarizeIntent([C], [run({ interventions })]).systems.spot.interventions;
    expect(iv.bySupport.verified).toMatchObject({ changes: 1, beneficial: 1 });
    // q2 matches the label with investigate, but that is directional, not proven
    expect(iv.bySupport.directional).toMatchObject({ changes: 1, beneficial: 1, harmful: 0 });
    // q4 same code but the label says mismatch: unreviewed, never directional
    expect(iv.bySupport.unreviewed).toMatchObject({ changes: 2, harmful: 1, wrongToWrong: 1 });
    expect(iv.bySupport.unattributed).toMatchObject({ changes: 1, wrongToWrong: 1 });
    expect(iv.byCode.unsupported_exclusion).toMatchObject({ changes: 2, directional: 1, unreviewed: 1, verified: 0 });
    expect(iv.byCode.protected_leads).toMatchObject({ changes: 1, verified: 1, beneficial: 1 });
  });

  it('contradicts protected_leads when the query had no leads, or the change was not from exclude', () => {
    const lie = [{ queryId: 'q2', code: 'protected_leads' }, { queryId: 'q3', code: 'protected_leads' }];
    const iv = summarizeIntent([C], [run({ interventions: lie })]).systems.spot.interventions;
    expect(iv.byCode.protected_leads).toMatchObject({ changes: 2, contradicted: 2, verified: 0 });
    expect(iv.bySupport.contradicted.changes).toBe(2);
  });

  it('verifies collateral only when the exact negative would hit another row', () => {
    const D = mk('C', [
      ['a', 'boots', 100, 0, 'keep'],
      ['b', 'boots', 100, 2, 'keep'],
      ['c', 'solo', 100, 0, 'keep'],
    ]);
    const r = [fd('a', 'exclude'), fd('b', 'keep'), fd('c', 'exclude')];
    const f = [fd('a', 'investigate'), fd('b', 'keep'), fd('c', 'investigate')];
    const iv = summarizeIntent([D], [
      run({ raw: r, final: f, interventions: [{ queryId: 'a', code: 'collateral' }, { queryId: 'c', code: 'collateral' }] }),
    ]).systems.spot.interventions;
    expect(iv.byCode.collateral).toMatchObject({ changes: 2, verified: 1, contradicted: 1 });
  });

  it('treats a run without an interventions list as unattributed, not as zero interventions', () => {
    const iv = summarizeIntent([C], [run()]).systems.spot.interventions;
    expect(iv.changed).toBe(6 - 1);
    expect(iv.attributedSlots).toBe(0);
    expect(iv.unattributedChanges).toBe(5);
    expect(iv.attributedChanges).toBe(0);
    expect(iv.byCode).toEqual({});
  });

  it('does not credit a slot whose final view failed', () => {
    const iv = summarizeIntent([C], [run({ final: [], interventions })]).systems.spot.interventions;
    expect(iv.comparedSlots).toBe(0);
    expect(iv.changed).toBe(0);
  });

  it('reports no changes for systems whose raw is final', () => {
    const iv = summarizeIntent([C], [run({ system: 'plain', final: raw })]).systems.plain.interventions;
    expect(iv).toMatchObject({ changed: 0, beneficial: 0, harmful: 0, wrongToWrong: 0 });
  });

  it('stays JSON serializable', () => {
    const s = summarizeIntent([C], [run({ interventions })]);
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
  });

  it('derives unattributed counts from the decisions saved in an old report', () => {
    const cases = [
      {
        queries: [
          { expected: 'keep' as Decision, predictions: { spot: [{ raw: 'exclude' as Decision, final: 'keep' as Decision }, { raw: 'exclude' as Decision, final: null }] } },
          { expected: 'exclude' as Decision, predictions: { spot: [{ raw: 'exclude' as Decision, final: 'investigate' as Decision }, { raw: 'exclude' as Decision, final: 'exclude' as Decision }] } },
        ],
      },
    ];
    const iv = summarizeReportChanges(cases, 'spot');
    expect(iv).toMatchObject({ changed: 2, beneficial: 1, harmful: 1, unattributedChanges: 2, attributedChanges: 0 });
    expect(iv.bySupport.unattributed.changes).toBe(2);
    expect(iv.bySupport.verified.changes).toBe(0);
  });

  it('exposes per-change detail for one run', () => {
    const ch = runChanges(C, run({ interventions }))!;
    expect(ch.find((c) => c.queryId === 'q1')).toMatchObject({ outcome: 'beneficial', support: 'verified', codes: ['protected_leads'] });
  });
});

describe('review template', () => {
  it('lists raw finding text, cited facts, codes and the expected why', () => {
    const t = buildReviewTemplate([C], [run({ interventions: [{ queryId: 'q1', code: 'protected_leads' }] })]);
    expect(t.items).toHaveLength(5);
    const q1 = t.items.find((i) => i.queryId === 'q1')!;
    expect(q1).toMatchObject({
      rawFindingReason: 'reason q1',
      expectedWhy: 'why q1',
      codes: ['protected_leads'],
      outcomeVersusLabel: 'beneficial',
      review: { verdict: 'unreviewed', notes: '' },
    });
    expect(q1.citedFacts).toEqual([{ id: 'f1', text: 'We sell boots' }]);
  });
});

const CASES = join(__dirname, '..', 'eval', 'intent', 'cases');
const MODEL = 'openai/gpt-4o-mini';
function tmp(): string {
  return mkdtempSync(join(tmpdir(), 'intent-iv-'));
}
function opts(over: Partial<CliOptions> = {}): CliOptions {
  const results = tmp();
  const cases = tmp();
  for (const id of DEV_IDS) copyFileSync(join(CASES, `${id}.json`), join(cases, `${id}.json`));
  return {
    suite: 'dev', live: true, runs: 1, model: MODEL, costCapUsd: 1, out: join(results, 'out.json'),
    traceDir: null, casesDir: cases, resultsDir: results, confirmSealedOnce: false, ...over,
  };
}
function excludeAll(): (r: CompleteRequest) => Promise<CompleteResponse> {
  return async (req) => {
    const p = JSON.parse(String(req.messages[1].content)) as {
      trusted: { business: { facts: Array<{ id: string }> } };
      untrusted: { queries: Array<{ id: string; adId: string; pageId: string }> };
    };
    const fact = p.trusted.business.facts[0]?.id;
    const findings = p.untrusted.queries.map((q) => ({
      queryId: q.id, decision: 'exclude', reason: 'Not offered.', factIds: [q.id, ...(fact ? [fact] : []), q.adId, q.pageId],
    }));
    return { content: JSON.stringify({ findings }), toolCalls: [], usage: { inputTokens: 10, outputTokens: 10, costUsd: 0 } };
  };
}

describe('cli wiring', () => {
  it('writes the review sheet only into the trace directory, with the report free of model text', async () => {
    const traceDir = join(tmp(), 'tr');
    const o = opts({ traceDir });
    const r = await runIntentEval(o, { complete: excludeAll() });
    expect(existsSync(join(traceDir, REVIEW_FILE))).toBe(true);
    const sheet = JSON.parse(readFileSync(join(traceDir, REVIEW_FILE), 'utf8')) as { items: Array<{ rawFindingReason: string }> };
    expect(sheet.items.length).toBeGreaterThan(0);
    expect(sheet.items[0].rawFindingReason).toBe('Not offered.');
    const report = readFileSync(o.out!, 'utf8');
    expect(report).not.toContain('Not offered.');
    expect(report).not.toContain('"why"');
    expect(r.summary.systems.spot.interventions.changed).toBeGreaterThan(0);
    expect(r.summary.systems['llm-raw'].interventions.changed).toBe(0);
  });

  it('refuses to replace the default dev-live report unless told to', async () => {
    const o = opts({ out: null });
    mkdirSync(o.resultsDir, { recursive: true });
    await runIntentEval(o, { complete: excludeAll() });
    expect(existsSync(join(o.resultsDir, 'dev-live.json'))).toBe(true);
    await expect(runIntentEval(o, { complete: excludeAll() })).rejects.toThrow(/already exists/);
    await expect(runIntentEval({ ...o, overwrite: true }, { complete: excludeAll() })).resolves.toBeTruthy();
  });

  it('reads the committed dev-live report without codes and without modifying it', () => {
    const saved = JSON.parse(readFileSync(join(__dirname, '..', 'eval', 'intent', 'results', 'dev-live.json'), 'utf8')) as {
      cases: Parameters<typeof summarizeReportChanges>[0];
      summary: { systems: Record<string, { raw: unknown; final: unknown }> };
    };
    const iv = summarizeReportChanges(saved.cases, 'spot');
    expect(iv.attributedChanges).toBe(0);
    expect(iv.changed).toBe(iv.unattributedChanges);
    expect(saved.summary.systems.spot).not.toHaveProperty('interventions');
  });
});
