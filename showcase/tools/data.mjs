// Copies the numbers and code excerpts the site shows out of Spot's committed files.
// Usage: node tools/data.mjs <path-to-spot-clone>
import { readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes, registerHooks } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const SRC = process.argv[2], OUT = join(import.meta.dirname, '..', 'assets');
const read = (p) => readFileSync(join(SRC, p), 'utf8').replace(/\r\n/g, '\n');
const json = (p) => JSON.parse(read(p));
const R = 'eval/intent/results/';
const [sealed, dev, old, probes, esci] = [json(R + 'sealed.json'), json(R + 'dev-live-verified.json'), json(R + 'dev-live-grounded.json'), json(R + 'probes-live-verified.json'), json('eval/esci/results/train-v1.json')];

const EXCERPTS = {
  leads: ['lib/intent/guard.ts', 167, 170], citation: ['lib/intent/guard.ts', 163, 166],
  support: ['lib/intent/guard.ts', 194, 208],
  collateral: ['lib/intent/guard.ts', 181, 193], redact: ['lib/intent/guard.ts', 233, 242],
  whole: ['lib/intent/guard.ts', 137, 139], pass: ['lib/intent/guard.ts', 205, 210], dest: ['lib/intent/guard.ts', 213, 219],
  ownWrite: ['lib/intent/revalidate.ts', 168, 171], drift: ['lib/intent/revalidate.ts', 173, 177], binding: ['lib/intent/revalidate.ts', 132, 140],
  idem: ['services/mock-ads/store.ts', 430, 441], claimBlock: ['lib/applier.ts', 172, 190],
  lease: ['worker/runner.ts', 166, 174], replay: ['worker/intent.ts', 153, 162],
  matcher: ['lib/intent/matching.ts', 83, 94], sealedLock: ['eval/intent/cli.ts', 340, 348],
};
const excerpts = {};
for (const [k, [path, a, b]] of Object.entries(EXCERPTS)) {
  const lines = read(path).split('\n').slice(a - 1, b);
  const pad = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length));
  excerpts[k] = { path, a, b, code: lines.map((l) => l.slice(pad)).join('\n') };
}

const stat = (s) => ({ right: s.correctDecisions, of: s.expectedQueries, caught: s.exclude.tp, caughtOf: s.exclude.tp + s.exclude.fn, wrong: s.harmfulExclusions.count, wrongOf: s.harmfulExclusions.expectedNonExclude });
const pred = (q, sys, field) => q.predictions[sys].map((p) => p[field] ?? null);
const grid = dev.cases.flatMap((c) => c.queries.map((q) => {
  const o = old.cases.find((x) => x.id === c.id).queries.find((x) => x.id === q.id);
  return { id: `${c.id}/${q.id}`, text: q.text, want: q.expected, oldRaw: pred(o, 'spot', 'raw'), oldFinal: pred(o, 'spot', 'final'), raw: pred(q, 'spot', 'raw'), final: pred(q, 'spot', 'final'), plain: pred(q, 'llm-raw', 'final'), codes: q.predictions.spot.map((p) => p.codes ?? []) };
}));
const count = (f) => grid.reduce((n, g) => n + g[f].filter((d) => d === g.want).length, 0);

const E = esci.systems, es = (s) => ({ right: E[s].primary.strictEiAccuracy.k, wrong: E[s].primary.eFalseExclusionRate.k, caught: E[s].primary.iExclusionRecall.k });
registerHooks({ resolve(spec, ctx, next) { return spec.includes('evals-data') || spec.startsWith('data:') ? next(spec, ctx) : next(spec, ctx); } });
const defsSrc = read('components/evals-data.ts');
const defs = stripTypeScriptTypes(defsSrc.slice(defsSrc.indexOf('const h ='), defsSrc.indexOf('export type Run =')), { mode: 'strip' });
const { BEHAVIOR_DEFS } = await import('data:text/javascript,' + encodeURIComponent(defs));

// Five searches at least one system got wrong, with exactly what the model was given.
const QUIZ = ['c008/q1', 'c030/q1', 'c002/q1', 'c029/q2', 'c029/q3'];
const quiz = QUIZ.map((id) => {
  const [c, q] = id.split('/'), { input, ...rest } = json(`eval/intent/cases/${c}.json`), s = input.queries.find((x) => x.id === q), g = grid.find((x) => x.id === id);
  const label = Object.values(rest).filter(Array.isArray).flat().find((x) => x.queryId === q), ad = input.ads.find((a) => a.id === s.adId), page = input.pages.find((p) => p.id === ad.pageId);
  if (label.decision !== g.want) throw new Error(`label mismatch ${id}`);
  return { id, shop: input.business.name, cycle: input.business.salesCycleDays, facts: input.business.facts.map((x) => x.text), text: s.text, clicks: s.clicks, costCents: s.costCents, leads: s.qualifiedLeads, days: s.daysObserved, ad: [ad.headline, ad.description], page: [page.title, page.body], want: g.want, why: label.why, plain: g.plain, final: g.final };
});

const f = sealed.summary.systems, d = dev.summary.systems, t = d.spot.telemetry;
const data = {
  sealed: { cases: sealed.caseCount, runs: sealed.runs, model: sealed.model, spent: sealed.spend.spentUsd, date: sealed.generatedAt, command: sealed.command, systems: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, stat(v.final)])) },
  dev: { cases: dev.caseCount, runs: dev.runs, model: dev.model, spent: dev.spend.spentUsd, cap: dev.spend.capUsd, command: dev.command, date: dev.generatedAt, hash: dev.benchmarkSha256, p50: t.p50LatencyMs, p95: t.p95LatencyMs, verifier: dev.verification, unguided: stat(d['llm-raw'].final), guided: stat(d.spot.raw), spot: stat(d.spot.final) },
  regression: { raw: old.summary.systems.spot.raw.correctDecisions, final: old.summary.systems.spot.final.correctDecisions, of: old.summary.systems.spot.final.expectedQueries, ...(({ changed, beneficial, harmful, wrongToWrong }) => ({ changed, beneficial, harmful, wrongToWrong }))(old.summary.systems.spot.interventions), byCode: Object.fromEntries(Object.entries(old.summary.systems.spot.interventions.byCode).map(([k, v]) => [k, v.changes])), date: old.generatedAt, fixed: stat(d.spot.final).right },
  probes: { right: probes.summary.systems.spot.final.correctDecisions, of: probes.summary.systems.spot.final.expectedQueries, cases: probes.caseCount, runs: probes.runs },
  esci: { n: 250, rows: esci.inputs.labelRows, raw: es('raw'), guided: es('guided'), spot: es('spot') },
  behaviours: BEHAVIOR_DEFS, grid, quiz,
};
const r = data.regression;
if (count('oldRaw') !== r.raw || count('oldFinal') !== r.final || count('final') !== r.fixed) throw new Error(`grid does not add up: ${count('oldRaw')} ${count('oldFinal')} ${count('final')}`);
writeFileSync(join(OUT, 'data.js'), `// Generated by tools/data.mjs from committed files at 59f2b2d. Do not edit.\nexport default ${JSON.stringify(data)};\n`);
writeFileSync(join(OUT, 'excerpts.js'), `// Generated by tools/data.mjs. Each excerpt is copied from the lines it links to.\nexport const PIN = '59f2b2dc845f175d64972b3d2756cf126584cc3f';\nexport const EXCERPTS = ${JSON.stringify(excerpts, null, 1)};\n`);
const { grid: _, behaviours: __, ...show } = data; console.log(JSON.stringify(show, null, 1)); for (const k in excerpts) console.log(`--- ${k}\n${excerpts[k].code}`);
