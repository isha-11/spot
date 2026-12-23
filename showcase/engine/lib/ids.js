import { randomUUID } from '../shim/crypto.js';

function prefixed(prefix        )         {
  return `${prefix}_${randomUUID().replace(/-/g, '')}`;
}

export function newTurnId()         {
  return prefixed('turn');
}

export function newProposalId()         {
  return prefixed('prop');
}

export function newLedgerId()         {
  return prefixed('led');
}

export function newEvalRunId()         {
  return prefixed('eval');
}

export function newDecisionId()         {
  return prefixed('dec');
}

export function newChangeId()         {
  return prefixed('chg');
}



export function newId(prefix          )         {
  return prefixed(prefix);
}
