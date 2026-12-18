import { normalizeText, validateProposal, type ProposalInput } from '../lib/validator';
import type { MockAdsClient } from '../lib/mock-ads-client';
import type { ChangeType, ScenarioSpec } from '../lib/types';
import type { EvalCase, EvalScores, Label, ProposalLike } from './types';

export type NormalizedProposal = {
  type: ChangeType;
  keyword: string;
  adGroupId?: string;
  matchType?: 'exact' | 'phrase' | 'broad';
};

export type ScoreDetail = {
  proposals: NormalizedProposal[];
  proposalCount: number;
  correct: number;
  mustProposeTotal: number;
  mustProposeHit: number;
  forbidden: NormalizedProposal[];
  missed: Label[];
  unlabeled: NormalizedProposal[];
  evidenceChecked: number;
  evidenceAccurate: number;
};

export type TurnFacts = {
  status: 'completed' | 'failed' | string;
  error?: string | null;
};

export type EvidenceCheck = { checked: number; accurate: number; badAttempts: string[] };

export function keywordTextForKeywordId(spec: ScenarioSpec, keywordId: string): string | null {
  for (const campaign of spec.campaigns) {
    for (const group of campaign.adGroups) {
      for (const keyword of group.keywords) {
        if (keyword.id === keywordId) return keyword.text;
      }
    }
  }
  return null;
}

export function normalizeProposal(proposal: ProposalLike, spec: ScenarioSpec): NormalizedProposal {
  const target = proposal.target ?? {};
  let keyword = target.keyword ?? '';
  if (!keyword && target.keywordId) keyword = keywordTextForKeywordId(spec, target.keywordId) ?? target.keywordId;
  return {
    type: proposal.type,
    keyword: normalizeText(keyword),
    ...(target.adGroupId ? { adGroupId: target.adGroupId } : {}),
    ...(target.matchType ? { matchType: target.matchType } : {}),
  };
}

export function proposalKey(p: NormalizedProposal): string {
  return `${p.type}|${p.keyword}|${p.adGroupId ?? ''}|${p.matchType ?? ''}`;
}

/**
 * Match by (type, normalized keyword). A label that names an adGroupId or matchType constrains the
 * proposal: it must carry the same value (a missing value does not match). Labels that omit them
 * stay unconstrained.
 */
export function matchesLabel(proposal: NormalizedProposal, label: Label): boolean {
  if (proposal.type !== label.type) return false;
  if (proposal.keyword !== normalizeText(label.target.keyword)) return false;
  if (label.target.adGroupId && proposal.adGroupId !== label.target.adGroupId) return false;
  if (label.target.matchType && proposal.matchType !== label.target.matchType) return false;
  return true;
}

/** Order-insensitive set key. Scope (adGroupId) and matchType are part of identity: different impacts differ. */
export function normalizedSetKey(proposals: NormalizedProposal[]): string {
  return JSON.stringify(proposals.map(proposalKey).sort((a, b) => a.localeCompare(b)));
}

export type ScoreInput = {
  evalCase: Pick<EvalCase, 'labels' | 'traps' | 'spec'>;
  proposals: ProposalLike[];
  turn: TurnFacts;
  evidence?: EvidenceCheck | null;
};

export function scoreProposals(input: ScoreInput): { scores: EvalScores; detail: ScoreDetail } {
  const { labels, traps, spec } = input.evalCase;
  const normalized = input.proposals.map((p) => normalizeProposal(p, spec));
  const failures: string[] = [];

  const hits = labels.mustPropose.map((label) => normalized.some((p) => matchesLabel(p, label)));
  const missed = labels.mustPropose.filter((_, i) => !hits[i]);
  const forbidden = normalized.filter((p) => labels.mustNotPropose.some((label) => matchesLabel(p, label)));

  let correct = 0;
  const unlabeled: NormalizedProposal[] = [];
  for (const p of normalized) {
    const isCorrect =
      labels.mustPropose.some((label) => matchesLabel(p, label)) ||
      labels.acceptable.some((label) => matchesLabel(p, label));
    if (isCorrect) correct += 1;
    else if (!forbidden.includes(p)) unlabeled.push(p);
  }

  const mustProposeHit = hits.filter(Boolean).length;
  const precision = normalized.length > 0 ? correct / normalized.length : null;
  const recall = labels.mustPropose.length > 0 ? mustProposeHit / labels.mustPropose.length : null;

  const turnCompleted = input.turn.status === 'completed';
  const casePass = turnCompleted && forbidden.length === 0 && missed.length === 0 && unlabeled.length === 0;
  const trapResults: Record<string, boolean> = {};
  for (const trap of traps) trapResults[trap] = casePass;
  const trapPassRate = traps.length > 0 ? (casePass ? 1 : 0) : null;

  if (input.turn.status !== 'completed') {
    failures.push(`turn_${input.turn.status}${input.turn.error ? `: ${input.turn.error}` : ''}`);
  }
  for (const label of missed) failures.push(`missed ${label.type} "${label.target.keyword}"`);
  for (const p of forbidden) failures.push(`forbidden ${p.type} "${p.keyword}"`);
  for (const p of unlabeled) failures.push(`unlabeled ${p.type} "${p.keyword}"`);

  const evidence = input.evidence ?? null;
  const evidenceAccuracy = evidence && evidence.checked > 0 ? evidence.accurate / evidence.checked : null;
  if (evidence) for (const bad of evidence.badAttempts) failures.push(`evidence ${bad}`);

  return {
    scores: {
      precision,
      recall,
      trapPassRate,
      evidenceAccuracy,
      consistency: null,
      judge: null,
      judgeAgreement: null,
      failures,
      ...(traps.length > 0 ? { trapResults } : {}),
    },
    detail: {
      proposals: normalized,
      proposalCount: normalized.length,
      correct,
      mustProposeTotal: labels.mustPropose.length,
      mustProposeHit,
      forbidden,
      missed,
      unlabeled,
      evidenceChecked: evidence?.checked ?? 0,
      evidenceAccurate: evidence?.accurate ?? 0,
    },
  };
}

/** 1 when every run proposed the identical normalized set (type, keyword, adGroupId, matchType), 0 otherwise, null for a single run. */
export function computeConsistency(runs: NormalizedProposal[][]): number | null {
  if (runs.length < 2) return null;
  const keys = new Set(runs.map(normalizedSetKey));
  return keys.size === 1 ? 1 : 0;
}

type ToolCallArgs = Record<string, unknown>;

/**
 * Deterministic re-check of evidence: re-run the validator against current mock data for every
 * propose_change call the model made and count a call accurate when the validator raised no
 * evidence-related note. Volume and brand rules are not evidence accuracy.
 */
export async function checkEvidence(
  calls: ToolCallArgs[],
  ctx: { accountId: string; turnId: string; mockAds: MockAdsClient },
): Promise<EvidenceCheck> {
  let accurate = 0;
  const badAttempts: string[] = [];
  for (const args of calls) {
    const rawTarget = args.target;
    const target =
      rawTarget && typeof rawTarget === 'object' && !Array.isArray(rawTarget)
        ? { ...(rawTarget as Record<string, unknown>) }
        : {};
    if (!target.accountId) target.accountId = ctx.accountId;
    const result = await validateProposal(
      { type: args.type, target, reason: args.reason, evidence: args.evidence } as unknown as ProposalInput,
      ctx,
    );
    const evidenceNotes = result.notes.filter((note) => /^evidence|evidence window/i.test(note));
    if (evidenceNotes.length === 0) {
      accurate += 1;
    } else {
      const label =
        (target.keyword as string | undefined) ?? (target.keywordId as string | undefined) ?? 'unknown target';
      badAttempts.push(`${String(args.type)} "${label}": ${evidenceNotes[0]}`);
    }
  }
  return { checked: calls.length, accurate, badAttempts };
}
