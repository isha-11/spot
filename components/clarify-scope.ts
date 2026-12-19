export type ScopeFact = { id: string; text: string };

export type ScopeCheck =
  | { kind: 'ok' }
  | { kind: 'simple'; polarity: 'yes' | 'no'; narrow: string; alternate: string }
  | { kind: 'broad'; fact: ScopeFact; statement: string; narrow: string };

export const NARROW_NO = 'No, we do not sell refurbished commercial espresso machines.';
export const NARROW_YES = 'Yes, we sell refurbished commercial espresso machines.';

const OWNER_PREFIX = /^\s*the business owner answered the question\s*["“”].*?["“”]\s*with:\s*/is;
const QUESTION = /refurbished\s+commercial\s+espresso\s+machines?/i;
const BASE_FACT = /\bsells?\s+new\s+commercial\b/i;
const QUALIFIER = /\b(refurbished|refurb|used|pre-?owned|second-?hand|reconditioned|renewed|open[- ]box)\b/;
const NEGATION = /\b(no|nope|nah|not|never|don'?t|dont|do not|doesn'?t|doesnt|does not|won'?t|wont|stop)\b/;
const SUBJECT = /\b(machines?|equipment|espresso|anything|any|products?)\b/;

const NEW_DENIAL = /\b(?:no|not|never|dont|don't|do not|doesnt|doesn't|does not|won't|wont|stopped|no longer)\s+(?:longer\s+)?(?:sell|sells|selling|offer|offers|carry|carries|have|stock)\s+(?:any\s+|brand[- ]new\s+)?new\b/;
const NO_MACHINES_AT_ALL = /\b(?:no|not|never|dont|don't|do not|doesnt|doesn't|does not)\b.*\b(?:machines?|equipment)\b.*\b(?:at all|whatsoever|of any kind)\b|\bno\s+(?:espresso\s+)?machines\b/;

export function stripOwnerPrefix(text: string): string {
  return text.replace(OWNER_PREFIX, '').trim();
}

function normalize(text: string): string {
  return stripOwnerPrefix(text).normalize('NFC').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
}

export function isRefurbishedQuestion(question: string | null | undefined): boolean {
  return !!question && QUESTION.test(question);
}

export function checkClarification(
  question: string | null | undefined,
  answer: string,
  facts: ScopeFact[],
): ScopeCheck {
  if (!isRefurbishedQuestion(question)) return { kind: 'ok' };
  const fact = facts.find((f) => BASE_FACT.test(f.text));
  if (!fact) return { kind: 'ok' };
  const t = normalize(answer);
  if (!t) return { kind: 'ok' };
  const plain = t.replace(/[.!?,\s]+$/g, '');
  if (/^(yes|yeah|yep|yup|sure|no|nope|nah)$/.test(plain)) {
    const yes = /^(yes|yeah|yep|yup|sure)$/.test(plain);
    return { kind: 'simple', polarity: yes ? 'yes' : 'no', narrow: yes ? NARROW_YES : NARROW_NO, alternate: yes ? NARROW_NO : NARROW_YES };
  }
  const broad = { kind: 'broad' as const, fact, statement: stripOwnerPrefix(answer).replace(/\s+/g, ' ').trim(), narrow: NARROW_NO };
  if (NEW_DENIAL.test(t) || NO_MACHINES_AT_ALL.test(t)) return broad;
  if (QUALIFIER.test(t) || /\bnew\b/.test(t)) return { kind: 'ok' };
  if (NEGATION.test(t) && SUBJECT.test(t) && /\b(sell|sells|selling|sold|machines?|offer|carry|have)\b/.test(t)) return broad;
  return { kind: 'ok' };
}
