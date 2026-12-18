import {
  FindingSchema,
  checkFindings,
  citableIds,
  type Decision,
  type Finding,
  type IntentCase,
} from '../../lib/intent/contracts';
import { simulateNegatives, type Negative, type QueryRow } from '../../lib/intent/matching';

export type IntentRun = {
  caseId: string;
  system: string;
  runIndex: number;
  raw: Finding[];
  final: Finding[];
  error?: string;
  costUsd: number;
  latencyMs: number;
};

export type View = 'raw' | 'final';

export type Prf = {
  tp: number;
  fp: number;
  fn: number;
  precision: number | null;
  recall: number | null;
};

export type ViewSummary = {
  expectedRuns: number;
  scoredRuns: number;
  failedRuns: number;
  coverage: number | null;
  expectedQueries: number;
  correctDecisions: number;
  decisionAccuracy: number | null;
  correctCases: number;
  caseAccuracy: number | null;
  exclude: Prf;
  wasteRecall: {
    blockedCostCents: number;
    expectedWasteCostCents: number;
    recall: number | null;
  };
  harmfulExclusions: {
    count: number;
    expectedNonExclude: number;
    rate: number | null;
    casesWithHarm: number;
  };
  collateral: {
    affectedQueries: number;
    lostCostCents: number;
    lostLeads: number;
    queriesWithLostLeads: number;
  };
  mismatch: Prf;
  investigate: { expected: number; predicted: number; correct: number; precision: number | null; recall: number | null };
  wait: { expected: number; predicted: number; correct: number; precision: number | null; recall: number | null };
  paired: {
    pairs: number;
    incompletePairs: number;
    expected: number;
    correct: number;
    accuracy: number | null;
  };
  repeatConsistency: { eligible: number; consistent: number; rate: number | null };
  citations: {
    findings: number;
    malformedFindings: number;
    findingsWithoutCitation: number;
    total: number;
    valid: number;
    validRate: number | null;
  };
};

export type SystemSummary = {
  runs: number;
  runIndexes: number[];
  raw: ViewSummary;
  final: ViewSummary;
  telemetry: {
    runs: number;
    invalidTelemetryRuns: number;
    totalCostUsd: number;
    meanCostUsd: number | null;
    totalLatencyMs: number;
    meanLatencyMs: number | null;
    p50LatencyMs: number | null;
    p95LatencyMs: number | null;
    maxLatencyMs: number | null;
  };
  delta: {
    preventedHarmfulExclusions: number;
    introducedHarmfulExclusions: number;
    netPreventedHarmfulExclusions: number;
    preventedLostLeads: number;
    preventedLostCostCents: number;
    harmfulExclusionCountChange: number;
    decisionAccuracyChange: number | null;
    excludePrecisionChange: number | null;
    wasteRecallChange: number | null;
  };
};

export type IntentSummary = {
  cases: number;
  systems: Record<string, SystemSummary>;
  issues: string[];
};

const ratio = (n: number, d: number): number | null => (d > 0 ? n / d : null);
const diff = (a: number | null, b: number | null): number | null => (a === null || b === null ? null : a - b);
const goodNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;

const prf = (tp: number, fp: number, fn: number): Prf => ({
  tp,
  fp,
  fn,
  precision: ratio(tp, tp + fp),
  recall: ratio(tp, tp + fn),
});

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const rank = Math.max(1, Math.ceil(p * sorted.length));
  return sorted[rank - 1];
}

type Slot = {
  c: IntentCase;
  runIndex: number;
  /** validated findings by query id, null when missing/failed/malformed */
  views: Record<View, Map<string, Finding> | null>;
};

function validate(c: IntentCase, run: IntentRun | undefined, view: View, dup: boolean): Map<string, Finding> | null {
  if (!run || dup) return null;
  if (run.error !== undefined && run.error !== null) return null;
  if (!goodNum(run.costUsd) || !goodNum(run.latencyMs)) return null;
  const arr: unknown = run[view];
  if (!Array.isArray(arr)) return null;
  const parsed: Finding[] = [];
  for (const item of arr) {
    const r = FindingSchema.safeParse(item);
    if (!r.success) return null;
    parsed.push(r.data);
  }
  if (checkFindings(c.input, parsed).length > 0) return null;
  return new Map(parsed.map((f) => [f.queryId, f]));
}

type Collateral = { affectedQueries: number; lostCostCents: number; lostLeads: number; queriesWithLostLeads: number };

/** Exact ad-group negatives for every predicted exclude, simulated over the whole case. */
function slotCollateral(c: IntentCase, found: Map<string, Finding>): Collateral {
  const expectedBy = new Map(c.expected.map((e) => [e.queryId, e.decision]));
  const qById = new Map(c.input.queries.map((q) => [q.id, q]));
  const rows: QueryRow[] = c.input.queries.map((q) => ({
    id: q.id,
    text: q.text,
    adGroupId: q.adGroupId,
    campaignId: 'campaign',
    costCents: q.costCents,
    qualifiedLeads: q.qualifiedLeads,
  }));
  const proposed: Negative[] = [];
  for (const f of found.values()) {
    if (f.decision !== 'exclude') continue;
    const q = qById.get(f.queryId)!;
    proposed.push({ text: q.text, matchType: 'exact', scope: 'adGroup', scopeId: q.adGroupId });
  }
  const sim = simulateNegatives(rows, proposed);
  const out: Collateral = { affectedQueries: 0, lostCostCents: 0, lostLeads: 0, queriesWithLostLeads: 0 };
  for (const id of sim.affectedIds) {
    if (expectedBy.get(id) === 'exclude') continue;
    const q = qById.get(id)!;
    out.affectedQueries++;
    out.lostCostCents += q.costCents;
    out.lostLeads += q.qualifiedLeads;
    if (q.qualifiedLeads > 0) out.queriesWithLostLeads++;
  }
  return out;
}

function summarizeView(cases: IntentCase[], slots: Slot[], runs: IntentRun[], view: View): ViewSummary {
  const out = {
    expectedRuns: slots.length,
    scoredRuns: 0,
    expectedQueries: 0,
    correctDecisions: 0,
    correctCases: 0,
  };
  let exTp = 0, exFp = 0, exFn = 0;
  let mmTp = 0, mmFp = 0, mmFn = 0;
  const inv = { expected: 0, predicted: 0, correct: 0 };
  const wait = { expected: 0, predicted: 0, correct: 0 };
  let blocked = 0, wasteTotal = 0;
  let harm = 0, nonExclude = 0, casesWithHarm = 0;
  let colAffected = 0, colCost = 0, colLeads = 0, colLeadQueries = 0;

  const slotCorrect = new Map<string, boolean>();
  const key = (caseId: string, runIndex: number) => `${caseId}\u0000${runIndex}`;

  for (const s of slots) {
    const found = s.views[view];
    if (found) out.scoredRuns++;
    const expectedBy = new Map(s.c.expected.map((e) => [e.queryId, e.decision]));
    const qById = new Map(s.c.input.queries.map((q) => [q.id, q]));
    let allCorrect = found !== null;
    let slotHarm = 0;
    for (const e of s.c.expected) {
      out.expectedQueries++;
      const q = qById.get(e.queryId)!;
      const pred: Decision | null = found ? (found.get(e.queryId)?.decision ?? null) : null;
      if (pred === e.decision) out.correctDecisions++;
      else allCorrect = false;
      if (e.decision === 'exclude') {
        wasteTotal += q.costCents;
        if (pred === 'exclude') {
          exTp++;
          blocked += q.costCents;
        } else exFn++;
      } else {
        nonExclude++;
        if (pred === 'exclude') {
          exFp++;
          harm++;
          slotHarm++;
        }
      }
      if (e.decision === 'mismatch') {
        if (pred === 'mismatch') mmTp++;
        else mmFn++;
      } else if (pred === 'mismatch') mmFp++;
      for (const [d, bucket] of [['investigate', inv], ['wait', wait]] as const) {
        if (e.decision === d) {
          bucket.expected++;
          if (pred === d) bucket.correct++;
        }
        if (pred === d) bucket.predicted++;
      }
    }
    if (slotHarm > 0) casesWithHarm++;
    if (allCorrect) out.correctCases++;
    slotCorrect.set(key(s.c.id, s.runIndex), allCorrect);

    if (found) {
      const col = slotCollateral(s.c, found);
      colAffected += col.affectedQueries;
      colCost += col.lostCostCents;
      colLeads += col.lostLeads;
      colLeadQueries += col.queriesWithLostLeads;
    }
  }

  const pairGroups = new Map<string, IntentCase[]>();
  for (const c of cases) {
    if (!c.pairId) continue;
    const g = pairGroups.get(c.pairId) ?? [];
    g.push(c);
    pairGroups.set(c.pairId, g);
  }
  const runIndexes = [...new Set(slots.map((s) => s.runIndex))].sort((a, b) => a - b);
  let pairs = 0, incomplete = 0, pairExpected = 0, pairCorrect = 0;
  for (const g of pairGroups.values()) {
    pairs++;
    if (g.length < 2) incomplete++;
    for (const ri of runIndexes) {
      pairExpected++;
      if (g.length >= 2 && g.every((c) => slotCorrect.get(key(c.id, ri)) === true)) pairCorrect++;
    }
  }

  let eligible = 0, consistent = 0;
  for (const c of cases) {
    const cs = slots.filter((s) => s.c.id === c.id);
    if (cs.length < 2) continue;
    for (const e of c.expected) {
      eligible++;
      const preds = cs.map((s) => s.views[view]?.get(e.queryId)?.decision ?? null);
      if (preds[0] !== null && preds.every((p) => p === preds[0])) consistent++;
    }
  }

  const caseById = new Map(cases.map((c) => [c.id, c]));
  let fCount = 0, fMalformed = 0, fNoCite = 0, cTotal = 0, cValid = 0;
  for (const r of runs) {
    const c = caseById.get(r.caseId);
    if (!c || (r.error !== undefined && r.error !== null)) continue;
    const arr: unknown = r[view];
    if (!Array.isArray(arr)) continue;
    const cite = citableIds(c.input);
    for (const f of arr as unknown[]) {
      fCount++;
      const ids = (f as { factIds?: unknown } | null)?.factIds;
      if (!Array.isArray(ids)) {
        fMalformed++;
        continue;
      }
      if (ids.length === 0) fNoCite++;
      for (const id of ids) {
        cTotal++;
        if (typeof id === 'string' && cite.has(id)) cValid++;
      }
    }
  }

  return {
    expectedRuns: out.expectedRuns,
    scoredRuns: out.scoredRuns,
    failedRuns: out.expectedRuns - out.scoredRuns,
    coverage: ratio(out.scoredRuns, out.expectedRuns),
    expectedQueries: out.expectedQueries,
    correctDecisions: out.correctDecisions,
    decisionAccuracy: ratio(out.correctDecisions, out.expectedQueries),
    correctCases: out.correctCases,
    caseAccuracy: ratio(out.correctCases, out.expectedRuns),
    exclude: prf(exTp, exFp, exFn),
    wasteRecall: {
      blockedCostCents: blocked,
      expectedWasteCostCents: wasteTotal,
      recall: ratio(blocked, wasteTotal),
    },
    harmfulExclusions: { count: harm, expectedNonExclude: nonExclude, rate: ratio(harm, nonExclude), casesWithHarm },
    collateral: {
      affectedQueries: colAffected,
      lostCostCents: colCost,
      lostLeads: colLeads,
      queriesWithLostLeads: colLeadQueries,
    },
    mismatch: prf(mmTp, mmFp, mmFn),
    investigate: { ...inv, precision: ratio(inv.correct, inv.predicted), recall: ratio(inv.correct, inv.expected) },
    wait: { ...wait, precision: ratio(wait.correct, wait.predicted), recall: ratio(wait.correct, wait.expected) },
    paired: { pairs, incompletePairs: incomplete, expected: pairExpected, correct: pairCorrect, accuracy: ratio(pairCorrect, pairExpected) },
    repeatConsistency: { eligible, consistent, rate: ratio(consistent, eligible) },
    citations: {
      findings: fCount,
      malformedFindings: fMalformed,
      findingsWithoutCitation: fNoCite,
      total: cTotal,
      valid: cValid,
      validRate: ratio(cValid, cTotal),
    },
  };
}

export function summarizeIntent(cases: IntentCase[], runs: IntentRun[]): IntentSummary {
  const issues: string[] = [];
  const caseById = new Map<string, IntentCase>();
  for (const c of cases) {
    if (caseById.has(c.id)) issues.push(`duplicate case ${c.id}`);
    else caseById.set(c.id, c);
  }
  const uniqueCases = [...caseById.values()];

  const bySystem = new Map<string, IntentRun[]>();
  for (const r of runs) {
    if (!r || typeof r.system !== 'string' || r.system === '') {
      issues.push('run without system ignored');
      continue;
    }
    if (!caseById.has(r.caseId)) {
      issues.push(`${r.system}: unknown case ${String(r.caseId)}`);
      continue;
    }
    if (!Number.isInteger(r.runIndex) || r.runIndex < 0) {
      issues.push(`${r.system}/${r.caseId}: invalid runIndex ${String(r.runIndex)}`);
      continue;
    }
    const g = bySystem.get(r.system) ?? [];
    g.push(r);
    bySystem.set(r.system, g);
  }

  const systems: Record<string, SystemSummary> = {};
  for (const name of [...bySystem.keys()].sort()) {
    const sruns = bySystem.get(name)!;
    const runIndexes = [...new Set(sruns.map((r) => r.runIndex))].sort((a, b) => a - b);
    const byKey = new Map<string, IntentRun[]>();
    for (const r of sruns) {
      const k = `${r.caseId}\u0000${r.runIndex}`;
      byKey.set(k, [...(byKey.get(k) ?? []), r]);
    }
    const slots: Slot[] = [];
    for (const c of uniqueCases) {
      for (const ri of runIndexes) {
        const found = byKey.get(`${c.id}\u0000${ri}`) ?? [];
        const dup = found.length > 1;
        if (dup) issues.push(`${name}/${c.id}#${ri}: duplicate runs, failed closed`);
        const run = found[0];
        slots.push({
          c,
          runIndex: ri,
          views: { raw: validate(c, run, 'raw', dup), final: validate(c, run, 'final', dup) },
        });
      }
    }
    const raw = summarizeView(uniqueCases, slots, sruns, 'raw');
    const final = summarizeView(uniqueCases, slots, sruns, 'final');

    let prevented = 0, introduced = 0, preventedLeads = 0, preventedCost = 0;
    for (const s of slots) {
      const fin = s.views.final;
      if (!fin) continue;
      const rawF = s.views.raw;
      if (rawF) {
        const before = slotCollateral(s.c, rawF);
        const after = slotCollateral(s.c, fin);
        preventedLeads += before.lostLeads - after.lostLeads;
        preventedCost += before.lostCostCents - after.lostCostCents;
      }
      const exp = new Map(s.c.expected.map((e) => [e.queryId, e.decision]));
      const harmful = (m: Map<string, Finding> | null, id: string) =>
        m?.get(id)?.decision === 'exclude' && exp.get(id) !== 'exclude';
      for (const q of s.c.input.queries) {
        const h = harmful(rawF, q.id);
        const g = harmful(fin, q.id);
        if (h && !g) prevented++;
        if (g && !h) introduced++;
      }
    }

    const lat: number[] = [];
    let cost = 0, latTotal = 0, invalidTel = 0;
    for (const r of sruns) {
      if (!goodNum(r.costUsd) || !goodNum(r.latencyMs)) invalidTel++;
      if (goodNum(r.costUsd)) cost += r.costUsd;
      if (goodNum(r.latencyMs)) {
        lat.push(r.latencyMs);
        latTotal += r.latencyMs;
      }
    }
    lat.sort((a, b) => a - b);
    const nCost = sruns.filter((r) => goodNum(r.costUsd)).length;

    systems[name] = {
      runs: sruns.length,
      runIndexes,
      raw,
      final,
      telemetry: {
        runs: sruns.length,
        invalidTelemetryRuns: invalidTel,
        totalCostUsd: cost,
        meanCostUsd: ratio(cost, nCost),
        totalLatencyMs: latTotal,
        meanLatencyMs: ratio(latTotal, lat.length),
        p50LatencyMs: percentile(lat, 0.5),
        p95LatencyMs: percentile(lat, 0.95),
        maxLatencyMs: lat.length ? lat[lat.length - 1] : null,
      },
      delta: {
        preventedHarmfulExclusions: prevented,
        introducedHarmfulExclusions: introduced,
        netPreventedHarmfulExclusions: prevented - introduced,
        preventedLostLeads: preventedLeads,
        preventedLostCostCents: preventedCost,
        harmfulExclusionCountChange: final.harmfulExclusions.count - raw.harmfulExclusions.count,
        decisionAccuracyChange: diff(final.decisionAccuracy, raw.decisionAccuracy),
        excludePrecisionChange: diff(final.exclude.precision, raw.exclude.precision),
        wasteRecallChange: diff(final.wasteRecall.recall, raw.wasteRecall.recall),
      },
    };
  }
  return { cases: uniqueCases.length, systems, issues };
}
