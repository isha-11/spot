import type { CompleteRequest, CompleteResponse } from '../llm/types';
import type { Finding, IntentInput } from './contracts';
import { guardFindings, type GuardResult } from './guard';
import type { Negative } from './matching';
import { verifyExclusions } from './verify';

export interface ReviewOptions {
  model: string;
  complete: (req: CompleteRequest) => Promise<CompleteResponse>;
}

export type ReviewResult = GuardResult & { verified: string[]; verificationError?: string };

/**
 * Guard the findings, verify only the exclusions the guard flagged as candidates,
 * then guard again with the verified ids. Model errors from `complete` propagate.
 */
export async function reviewFindings(
  input: IntentInput,
  raw: Finding[],
  existing: Negative[],
  options: ReviewOptions,
): Promise<ReviewResult> {
  const first = guardFindings(input, raw, existing);
  const candidates = first.verificationCandidates;
  if (candidates.length === 0) return { ...first, verified: [] };

  const { verified, error } = await verifyExclusions(input, candidates, options);
  const base: ReviewResult = { ...first, verified, ...(error === undefined ? {} : { verificationError: error }) };
  if (verified.length === 0) return base;

  const second = guardFindings(input, raw, existing, new Set(verified));
  return { ...second, verificationCandidates: candidates, verified, ...(error === undefined ? {} : { verificationError: error }) };
}
