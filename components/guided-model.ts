import type { Decision } from '../lib/intent/contracts';
import type { Contrast } from '../app/stories/stories';
import { isAlreadyBlocked, simulatePhrase, type IntentAudit, type RowView } from './intent-view';

/** Pure logic behind the guided story review. No React, no network. */

const LANES: Decision[] = ['exclude', 'investigate', 'mismatch', 'wait', 'keep'];

export type Lane = { decision: Decision; count: number };

/** Rows Spot gave a verdict, excluding searches an existing negative already stops. */
export function laneCounts(rows: RowView[]): Lane[] {
  return LANES.map((decision) => ({
    decision,
    count: rows.filter((r) => r.decision === decision && !isAlreadyBlocked(r)).length,
  }));
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function join(parts: string[]): string {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** The closing line of the opening scene, built from the verdict counts. */
export function foundLine(lanes: Lane[]): string {
  const n = (d: Decision) => lanes.find((l) => l.decision === d)?.count ?? 0;
  const parts: string[] = [];
  if (n('exclude')) parts.push(`${plural(n('exclude'), 'search', 'searches')} to block`);
  if (n('investigate')) parts.push(`${plural(n('investigate'), 'question', 'questions')} for you`);
  if (n('mismatch')) parts.push(`${plural(n('mismatch'), 'page', 'pages')} to fix`);
  if (n('wait')) parts.push(`${n('wait')} to wait on`);
  if (n('keep')) parts.push(`${n('keep')} to keep`);
  return parts.length ? `Spot found ${join(parts)}.` : 'Spot has no findings for these searches yet.';
}

export type ResolvedContrast =
  | { kind: 'pair'; a: RowView; b: RowView; mark: string; angle: string }
  | { kind: 'page'; row: RowView; angle: string; fit: { title: string } | null };

/** Looks the story's contrast up in the turn data. Null when an id is missing, so nothing is invented. */
export function resolveContrast(contrast: Contrast | undefined, rows: RowView[]): ResolvedContrast | null {
  if (!contrast) return null;
  const byId = new Map(rows.map((r) => [r.queryId, r]));
  if (contrast.kind === 'pair') {
    const a = byId.get(contrast.ids[0]);
    const b = byId.get(contrast.ids[1]);
    if (!a || !b || !a.decision || !b.decision) return null;
    return { kind: 'pair', a, b, mark: contrast.mark, angle: contrast.angle };
  }
  const row = byId.get(contrast.id);
  if (!row || !row.decision) return null;
  const fit = row.citations.find((c) => c.kind === 'page' && c.id !== row.pageId);
  const fitTitle = fit ? fit.body.split(' — ')[0] : null;
  return { kind: 'page', row, angle: contrast.angle, fit: fitTitle ? { title: fitTitle } : null };
}

export type Step =
  | { kind: 'block'; row: RowView }
  | { kind: 'ask'; row: RowView };

/** What needs the owner, in review order: blocks first, then questions. */
export function buildSteps(rows: RowView[]): Step[] {
  const blocks = rows.filter((r) => r.decision === 'exclude' && r.proposal && !r.blockedReason).map((row): Step => ({ kind: 'block', row }));
  const asks = rows
    .filter((r) => r.decision === 'investigate' && r.question && !r.blockedReason)
    .map((row): Step => ({ kind: 'ask', row }));
  return [...blocks, ...asks];
}

export function stepDone(step: Step): boolean {
  return step.kind === 'block' ? !!step.row.proposal && step.row.proposal.state !== 'awaiting_approval' : false;
}

export function stepAction(row: RowView): 'approve' | 'reject' | null {
  const a = row.decisionRecord?.action;
  if (a === 'approve' || a === 'reject') return a;
  const st = row.proposal?.state;
  if (st === 'rejected') return 'reject';
  if (st && st !== 'awaiting_approval' && st !== 'validator_rejected') return 'approve';
  return null;
}

/** First step that still needs an answer. Equals steps.length when nothing is left. */
export function firstOpenStep(steps: Step[]): number {
  const i = steps.findIndex((s) => !stepDone(s));
  return i === -1 ? steps.length : i;
}

const STOP = new Set(['for', 'the', 'a', 'an', 'of', 'and', 'to', 'in', 'on', 'with', 'near']);

function tokens(text: string): string[] {
  return [...new Set(text.toLowerCase().match(/[a-z0-9]+/g) ?? [])].filter((t) => !STOP.has(t));
}

export type Impact = {
  /** Searches the exact negative matches, from the matching simulation. */
  matched: number;
  matchedCostCents: number;
  /** Qualified leads on searches the block would catch. Anything above zero is a warning. */
  leadsAtRisk: number;
  /** Searches that keep running. */
  untouched: number;
  /** The closest search that keeps running and has leads, with the words it shares. */
  neighbour: { row: RowView; shared: string[] } | null;
};

/** What this exact block matches and what it leaves alone, using the same matcher as the backend. */
export function blockImpact(audit: IntentAudit, row: RowView, rows: RowView[]): Impact {
  const sim = simulatePhrase(audit, row.text, 'exact');
  const others = rows.filter((r) => r.queryId !== row.queryId);
  const affected = new Set(sim.result.affectedIds);
  const mine = tokens(row.text);
  const df = new Map<string, number>();
  for (const r of rows) for (const t of tokens(r.text)) df.set(t, (df.get(t) ?? 0) + 1);
  const scored = others
    .filter((r) => !affected.has(r.queryId) && r.qualifiedLeads > 0)
    .map((r) => {
      const common = tokens(r.text).filter((t) => mine.includes(t));
      const telling = common.filter((t) => (df.get(t) ?? 0) < rows.length && (df.get(t) ?? 0) / rows.length <= 0.34);
      return { row: r, shared: telling, score: common.length };
    })
    .filter((x) => x.score > 0)
    .sort((x, y) => y.shared.length - x.shared.length || y.score - x.score || y.row.qualifiedLeads - x.row.qualifiedLeads);
  const top = scored[0];
  return {
    matched: sim.result.affectedIds.length,
    matchedCostCents: sim.result.costCents,
    leadsAtRisk: sim.result.qualifiedLeads,
    untouched: others.filter((r) => !affected.has(r.queryId)).length,
    neighbour: top ? { row: top.row, shared: top.shared.slice(0, 2) } : null,
  };
}

/** The one-line outcome shown after an approval. Truthful to a simulation. */
export function approveOutcome(impact: Impact): string {
  const tail = impact.neighbour
    ? `“${impact.neighbour.row.text}” still runs.`
    : impact.untouched > 0
      ? `Your other ${plural(impact.untouched, 'search', 'searches')} still ${impact.untouched === 1 ? 'runs' : 'run'}.`
      : '';
  return `Your ad stops showing for this exact search. ${tail}`.trim();
}

export const REJECT_OUTCOME = 'Not blocked. The search keeps running.';

/** One quiet line for searches Spot left alone, taken from the verdict and the turn data. */
export function leftAloneLine(row: RowView): string {
  switch (row.decision) {
    case 'mismatch':
      return 'Right searcher, wrong ad or page. Fix the destination; Spot does not edit it.';
    case 'wait':
      return `Only ${row.daysObserved} days of data so far. Look again after a full sales cycle.`;
    case 'keep':
      return `${row.qualifiedLeads} qualified ${row.qualifiedLeads === 1 ? 'lead' : 'leads'} so far. Blocking would cost customers.`;
    default:
      return '';
  }
}
