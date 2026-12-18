import type { Decision as DecisionRecord, LedgerEntry, Proposal } from '../lib/types';
import type { Decision, Finding, IntentInput } from '../lib/intent/contracts';
import { simulateNegatives, type Negative, type QueryRow, type SimulationResult } from '../lib/intent/matching';

export type IntentAudit = {
  input: IntentInput;
  findings: Finding[] | null;
  blocked: { queryId: string; reason: string }[] | null;
  existing: Negative[] | null;
};

export const GROUP_ORDER: Decision[] = ['exclude', 'investigate', 'mismatch', 'wait', 'keep'];

export const GROUP_META: Record<Decision, { title: string; blurb: string }> = {
  exclude: { title: 'Block these searches', blurb: 'People searching for something you do not sell.' },
  investigate: { title: 'Spot needs your answer', blurb: 'The evidence is not enough to decide. A short answer settles it.' },
  mismatch: { title: 'Ad or page mismatch', blurb: 'The searcher is right; the ad or landing page is not.' },
  wait: { title: 'Too early to tell', blurb: 'Your sales cycle is longer than the data so far.' },
  keep: { title: 'Keep running', blurb: 'These searches look like real buyers.' },
};

export type Citation = { id: string; kind: 'fact' | 'query' | 'ad' | 'page' | 'unknown'; label: string; body: string };

export type RowView = {
  queryId: string;
  text: string;
  adGroupId: string;
  decision: Decision | null;
  reason: string;
  question: string | null;
  clicks: number;
  costCents: number;
  qualifiedLeads: number;
  daysObserved: number;
  citations: Citation[];
  ad: { headline: string; description: string } | null;
  page: { title: string; body: string } | null;
  blockedReason: string | null;
  proposal: Proposal | null;
  decisionRecord: DecisionRecord | null;
  ledger: LedgerEntry | null;
};

export function usd(cents: number): string {
  const n = Number.isFinite(cents) ? cents / 100 : 0;
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

export function resolveCitations(input: IntentInput, ids: string[]): Citation[] {
  return ids.map((id) => {
    const fact = input.business.facts.find((f) => f.id === id);
    if (fact) return { id, kind: 'fact', label: 'Business fact', body: fact.text };
    const q = input.queries.find((x) => x.id === id);
    if (q) return { id, kind: 'query', label: 'Search', body: `“${q.text}”` };
    const ad = input.ads.find((x) => x.id === id);
    if (ad) return { id, kind: 'ad', label: 'Ad', body: `${ad.headline}${ad.description ? ` — ${ad.description}` : ''}` };
    const page = input.pages.find((x) => x.id === id);
    if (page) return { id, kind: 'page', label: 'Page', body: `${page.title}${page.body ? ` — ${page.body}` : ''}` };
    return { id, kind: 'unknown', label: 'Unknown source', body: id };
  });
}

export function findProposal(proposals: Proposal[], text: string, adGroupId: string): Proposal | null {
  return proposals.find((p) => p.target?.keyword === text && p.target?.adGroupId === adGroupId) ?? null;
}

export function buildRows(
  audit: IntentAudit,
  proposals: Proposal[],
  decisions: DecisionRecord[],
  ledger: LedgerEntry[],
): RowView[] {
  const { input } = audit;
  const findings = new Map((audit.findings ?? []).map((f) => [f.queryId, f]));
  const blocked = new Map((audit.blocked ?? []).map((b) => [b.queryId, b.reason]));
  return input.queries.map((q) => {
    const f = findings.get(q.id) ?? null;
    const ad = input.ads.find((a) => a.id === q.adId) ?? null;
    const page = ad ? input.pages.find((p) => p.id === ad.pageId) ?? null : null;
    const proposal = findProposal(proposals, q.text, q.adGroupId);
    const decisionRecord = proposal
      ? [...decisions].filter((d) => d.proposalId === proposal.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).pop() ?? null
      : null;
    return {
      queryId: q.id,
      text: q.text,
      adGroupId: q.adGroupId,
      decision: f?.decision ?? null,
      reason: f?.reason ?? '',
      question: f?.question ?? null,
      clicks: q.clicks,
      costCents: q.costCents,
      qualifiedLeads: q.qualifiedLeads,
      daysObserved: q.daysObserved,
      citations: f ? resolveCitations(input, f.factIds) : [],
      ad: ad ? { headline: ad.headline, description: ad.description } : null,
      page: page ? { title: page.title, body: page.body } : null,
      blockedReason: blocked.get(q.id) ?? null,
      proposal,
      decisionRecord,
      ledger: proposal ? ledger.find((l) => l.proposalId === proposal.id) ?? null : null,
    };
  });
}

export type Group = { decision: Decision | 'unreviewed'; title: string; blurb: string; rows: RowView[] };

export function groupRows(rows: RowView[]): Group[] {
  const groups: Group[] = GROUP_ORDER.map((d) => ({
    decision: d,
    ...GROUP_META[d],
    rows: rows.filter((r) => r.decision === d),
  }));
  const rest = rows.filter((r) => r.decision === null);
  if (rest.length) groups.push({ decision: 'unreviewed', title: 'Not reviewed yet', blurb: 'Spot has not produced a finding for these.', rows: rest });
  return groups.filter((g) => g.rows.length > 0);
}

export type OutcomeView = { tone: 'ok' | 'warn' | 'bad' | 'info' | 'neutral'; label: string; detail: string };

/** Requested vs confirmed. Only a confirmed ledger outcome is ever shown as success. */
export function outcomeView(proposal: Proposal | null, ledger: LedgerEntry | null): OutcomeView | null {
  if (ledger) {
    switch (ledger.outcome) {
      case 'confirmed':
        return { tone: 'ok', label: 'Confirmed', detail: 'Requested change was read back from the account.' };
      case 'partially_applied':
        return { tone: 'warn', label: 'Partially applied, not a success', detail: 'The change was requested but the account did not fully confirm it.' };
      case 'failed':
        return { tone: 'bad', label: 'Failed', detail: ledger.error ?? 'The change was not applied.' };
      default:
        return { tone: 'info', label: 'Requested, not yet confirmed', detail: 'Waiting for the account to confirm.' };
    }
  }
  if (!proposal) return null;
  switch (proposal.state) {
    case 'awaiting_approval':
      return { tone: 'info', label: 'Awaiting your decision', detail: '' };
    case 'rejected':
      return { tone: 'neutral', label: 'Rejected', detail: 'No change was made.' };
    case 'validator_rejected':
      return { tone: 'bad', label: 'Blocked by validator', detail: proposal.validatorNotes.join(' ') };
    case 'approved':
    case 'edited':
    case 'applying':
      return { tone: 'info', label: 'Requested, not yet confirmed', detail: '' };
    case 'confirmed':
      return { tone: 'warn', label: 'Marked confirmed, no ledger entry yet', detail: '' };
    case 'partially_applied':
      return { tone: 'warn', label: 'Partially applied, not a success', detail: '' };
    case 'failed':
      return { tone: 'bad', label: 'Failed', detail: '' };
    default:
      return { tone: 'neutral', label: 'Proposed', detail: '' };
  }
}

export function canDecide(row: RowView, readOnly: boolean): boolean {
  return !readOnly && row.proposal?.state === 'awaiting_approval' && !row.blockedReason;
}

export type SimulationView = {
  negative: Negative | null;
  result: SimulationResult;
  collateral: { id: string; text: string; costCents: number; qualifiedLeads: number }[];
};

export function simulatePhrase(
  audit: IntentAudit,
  phrase: string,
  matchType: 'exact' | 'phrase',
): SimulationView {
  const input = audit.input;
  const rows: QueryRow[] = input.queries.map((q) => ({
    id: q.id,
    text: q.text,
    adGroupId: q.adGroupId,
    campaignId: input.business.id,
    costCents: q.costCents,
    qualifiedLeads: q.qualifiedLeads,
  }));
  const negative: Negative = { text: phrase, matchType, scope: 'campaign', scopeId: input.business.id };
  const valid = phrase.trim().length > 0;
  const result = simulateNegatives(rows, valid ? [negative] : [], audit.existing ?? []);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const collateral = result.affectedIds
    .map((id) => byId.get(id)!)
    .filter((r) => r.qualifiedLeads > 0)
    .map((r) => ({ id: r.id, text: r.text, costCents: r.costCents, qualifiedLeads: r.qualifiedLeads }));
  return { negative: valid ? negative : null, result, collateral };
}
