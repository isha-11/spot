import type { Decision, Finding } from '../lib/intent/contracts';
import { VERDICT } from './verdicts';
import { isAlreadyBlocked } from './intent-view';

export type Clarification = {
  previousTurnId: string;
  queryId: string;
  question: string;
  answer: string;
  previousFindings: Finding[];
};

export type ReviewRow = {
  queryId: string;
  text: string;
  decision: Decision | null;
  reason: string;
  question: string | null;
  blockedReason: string | null;
  proposal?: { state: string } | null;
};

export type VerdictChange = {
  queryId: string;
  text: string;
  from: Decision | null;
  to: Decision | null;
  /** True when the search had no earlier finding at all. */
  isNew: boolean;
  changed: boolean;
  /** An existing negative keyword already blocks this search, so no new block is needed. */
  alreadyBlocked: boolean;
  fromLabel: string;
  toLabel: string;
};

export type ReviewChange = {
  /** Null when the answered search is not part of this review any more. */
  target: (VerdictChange & { reason: string; question: string | null; blockedReason: string | null; proposalState: string | null }) | null;
  /** Other searches whose recommendation differs from the earlier review. */
  others: VerdictChange[];
  /** Other searches whose recommendation is the same as before. */
  unchanged: number;
  /** Searches that had a finding before but are not in this review. */
  removed: number;
  /** Total recommendation changes, including the answered search. */
  changeCount: number;
};

export const ALREADY_BLOCKED_NOTE = 'An existing rule already blocks this search. No new block is needed.';

export function verdictLabel(decision: Decision | null): string {
  return decision ? VERDICT[decision] : 'No recommendation';
}

function change(row: ReviewRow, prev: Map<string, Decision>): VerdictChange {
  const from = prev.get(row.queryId) ?? null;
  const isNew = !prev.has(row.queryId);
  const alreadyBlocked = isAlreadyBlocked(row);
  return {
    queryId: row.queryId,
    text: row.text,
    from,
    to: row.decision,
    isNew,
    changed: isNew ? true : from !== row.decision,
    alreadyBlocked,
    fromLabel: isNew ? 'New search' : verdictLabel(from),
    toLabel: alreadyBlocked ? 'Already blocked' : verdictLabel(row.decision),
  };
}

/** Compares the earlier findings carried by a clarification with the rows of the new review. */
export function compareReviews(clarification: Clarification, rows: ReviewRow[]): ReviewChange {
  const prev = new Map<string, Decision>();
  for (const f of clarification.previousFindings ?? []) prev.set(f.queryId, f.decision);

  const targetRow = rows.find((r) => r.queryId === clarification.queryId) ?? null;
  const target = targetRow
    ? {
        ...change(targetRow, prev),
        reason: targetRow.reason,
        question: targetRow.question,
        blockedReason: targetRow.blockedReason,
        proposalState: targetRow.proposal?.state ?? null,
      }
    : null;

  const others = rows.filter((r) => r.queryId !== clarification.queryId).map((r) => change(r, prev));
  const changedOthers = others.filter((o) => o.changed);
  const present = new Set(rows.map((r) => r.queryId));
  const removed = [...prev.keys()].filter((id) => !present.has(id)).length;

  return {
    target,
    others: changedOthers,
    unchanged: others.length - changedOthers.length,
    removed,
    changeCount: changedOthers.length + (target?.changed ? 1 : 0),
  };
}

/** Plain next action for the answered search, based only on its new recommendation. */
export function nextActionFor(decision: Decision | null, readOnly: boolean, proposalState: string | null = null): string {
  if (decision === 'exclude' && proposalState && proposalState !== 'awaiting_approval') {
    if (proposalState === 'rejected') return 'This block was rejected. No change was made.';
    if (proposalState === 'validator_rejected') return 'A safety check stopped this block. No change was made.';
    return 'This block was already approved. See its status in the list below.';
  }
  if (decision === 'exclude' && !proposalState) return 'Spot recommends blocking this search. No block request is waiting for you.';
  switch (decision) {
    case 'investigate':
      return readOnly
        ? 'Spot still has a question about this search.'
        : 'Spot still needs an answer for this search. Answer its new question in the list below.';
    case 'exclude':
      return readOnly
        ? 'Spot recommends blocking this search.'
        : 'Check the block recommendation below. Nothing is applied until you approve it.';
    case 'keep':
      return 'Nothing to do. This search keeps running.';
    case 'mismatch':
      return 'The fix is on the ad or landing page. Spot does not edit those.';
    case 'wait':
      return 'Leave it running and look again after more days of data.';
    default:
      return 'Spot gave no recommendation for this search.';
  }
}

const OWNER_FACT = /^The business owner answered the question "([\s\S]*)" with: ([\s\S]*)$/;

export type OwnerFact = { id: string; question: string | null; answer: string; text: string };

/** Newest saved owner answer among business facts, or null. Uses only the saved fact id and text. */
export function latestOwnerFact(facts: { id: string; text: string }[]): OwnerFact | null {
  for (let i = facts.length - 1; i >= 0; i -= 1) {
    const f = facts[i];
    if (!f.id.startsWith('f_clarification_')) continue;
    const m = OWNER_FACT.exec(f.text);
    return { id: f.id, question: m ? m[1] : null, answer: m ? m[2] : f.text, text: f.text };
  }
  return null;
}
