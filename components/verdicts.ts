import type { Decision } from '../lib/intent/contracts';

export const VERDICT: Record<Decision, string> = {
  exclude: 'Block',
  keep: 'Keep',
  mismatch: 'Fix the page',
  investigate: 'Ask the owner',
  wait: 'Wait',
};

export const VERDICT_MEANING: Record<Decision, string> = {
  exclude: 'Stop paying for this search. The searcher is not someone the business can serve.',
  keep: 'Keep buying this search. The searcher fits what the business sells.',
  mismatch: 'Right searcher, wrong destination. The ad or page does not deliver what the search is asking for.',
  investigate: 'Spot cannot tell from the facts it has, so it asks the owner instead of guessing.',
  wait: 'Too little data to judge. Revisit after a full sales cycle.',
};
