import { randomUUID } from 'node:crypto';

function prefixed(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '')}`;
}

export function newTurnId(): string {
  return prefixed('turn');
}

export function newProposalId(): string {
  return prefixed('prop');
}

export function newLedgerId(): string {
  return prefixed('led');
}

export function newEvalRunId(): string {
  return prefixed('eval');
}

export function newDecisionId(): string {
  return prefixed('dec');
}

export function newChangeId(): string {
  return prefixed('chg');
}

export type IdPrefix = 'turn' | 'prop' | 'led' | 'eval' | 'dec' | 'chg';

export function newId(prefix: IdPrefix): string {
  return prefixed(prefix);
}
