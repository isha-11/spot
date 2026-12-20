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

export type GroupMeta = { title: string; short: string; blurb: string; consequence: string };

export const GROUP_META: Record<Decision, GroupMeta> = {
  exclude: {
    title: 'Block',
    short: 'Block',
    blurb: 'People searching for something this business does not sell.',
    consequence: 'Approving stops your ad showing for this exact search. Nothing else changes.',
  },
  investigate: {
    title: 'Ask the owner',
    short: 'Ask the owner',
    blurb: 'The evidence is not enough to decide. A short answer settles it.',
    consequence: 'Your answer starts a new review. No account change is made by answering.',
  },
  mismatch: {
    title: 'Fix the page',
    short: 'Fix the page',
    blurb: 'The searcher is right, but the ad or landing page does not match what they wanted.',
    consequence: 'Blocking would lose a good searcher. The fix is to the ad or page, which Spot does not edit.',
  },
  wait: {
    title: 'Wait',
    short: 'Wait',
    blurb: 'Your sales cycle is longer than the data so far, so judging now would be a guess.',
    consequence: 'Leave it running and look again once more days have passed.',
  },
  keep: {
    title: 'Keep',
    short: 'Keep',
    blurb: 'These searches look like real buyers.',
    consequence: 'Nothing to do. Blocking these would cost you customers.',
  },
};

export type Citation = { id: string; kind: 'fact' | 'query' | 'ad' | 'page' | 'unknown'; label: string; body: string; title?: string };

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
  adId: string | null;
  pageId: string | null;
  ad: { headline: string; description: string } | null;
  page: { title: string; body: string } | null;
  blockedReason: string | null;
  proposal: Proposal | null;
  decisionRecord: DecisionRecord | null;
  ledger: LedgerEntry | null;
};

export function leadsLabel(n: number): string {
  return `${n} qualified ${n === 1 ? 'lead' : 'leads'}`;
}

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
    if (ad) return { id, kind: 'ad', label: 'Ad', body: `${ad.headline}${ad.description ? `: ${ad.description}` : ''}` };
    const page = input.pages.find((x) => x.id === id);
    if (page) return { id, kind: 'page', label: 'Page', body: `${page.title}${page.body ? `: ${page.body}` : ''}`, title: page.title };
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
      adId: ad?.id ?? null,
      pageId: page?.id ?? null,
      ad: ad ? { headline: ad.headline, description: ad.description } : null,
      page: page ? { title: page.title, body: page.body } : null,
      blockedReason: blocked.get(q.id) ?? null,
      proposal,
      decisionRecord,
      ledger: proposal ? ledger.find((l) => l.proposalId === proposal.id) ?? null : null,
    };
  });
}

export const ALREADY_BLOCKED_REASON = 'This search is already blocked by an existing negative keyword.';

export function isAlreadyBlocked(row: Pick<RowView, 'decision' | 'blockedReason'>): boolean {
  return row.decision === 'investigate' && row.blockedReason === ALREADY_BLOCKED_REASON;
}

export type Group = { decision: Decision | 'unreviewed' | 'already_blocked'; title: string; short: string; blurb: string; consequence: string; rows: RowView[] };

export function groupRows(rows: RowView[]): Group[] {
  const groups: Group[] = GROUP_ORDER.map((d) => ({
    decision: d,
    ...GROUP_META[d],
    rows: rows.filter((r) => r.decision === d && !isAlreadyBlocked(r)),
  }));
  groups.push({
    decision: 'already_blocked',
    title: 'Already blocked',
    short: 'Already blocked',
    blurb: 'An existing negative keyword already stops these searches.',
    consequence: 'Nothing to answer or approve. Spot found no gap to fill.',
    rows: rows.filter(isAlreadyBlocked),
  });
  const rest = rows.filter((r) => r.decision === null);
  if (rest.length) groups.push({ decision: 'unreviewed', title: 'Not reviewed yet', short: 'Not reviewed', blurb: 'Spot has not produced a finding for these.', consequence: 'No recommendation yet.', rows: rest });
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
