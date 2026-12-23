

























// Google Ads only considers the first 16 words of a search term for negatives.
const MAX_QUERY_WORDS = 16;
const INVALID_NEGATIVE_CHARS = /[,!@%^(){};~`<>?\\|=]/;

function tokenize(text        )           {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/\./g, '')
    .split(/\s+/)
    .filter(Boolean);
}

/** Returns null when the negative is invalid or empty (matches nothing). */
function negativeTokens(text         )                  {
  if (typeof text !== 'string' || INVALID_NEGATIVE_CHARS.test(text)) return null;
  const tokens = tokenize(text.replace(/\bsite:\S*/gi, ' '))
    .filter((t) => !t.startsWith('-'))
    .map((t) => (/^\++$/.test(t) ? '' : t.replace(/\+(?!$)/g, '').replace(/^\++/, '')))
    .filter(Boolean);
  return tokens.length > 0 ? tokens : null;
}

function queryTokens(text         )           {
  if (typeof text !== 'string') return [];
  const cleaned = text.replace(/[,!@%^(){};~`<>?\\|=:"'\[\]\/_]+/g, ' ').replace(/\+(?!$)/g, '');
  return tokenize(cleaned).slice(0, MAX_QUERY_WORDS);
}

export function isValidNegative(negative          )          {
  return (
    !!negative &&
    typeof negative.scopeId === 'string' &&
    negative.scopeId.length > 0 &&
    (negative.scope === 'campaign' || negative.scope === 'adGroup') &&
    (negative.matchType === 'exact' || negative.matchType === 'phrase' || negative.matchType === 'broad') &&
    negativeTokens(negative.text) !== null
  );
}

function inScope(query          , negative          )          {
  return negative.scope === 'campaign'
    ? query.campaignId === negative.scopeId
    : query.adGroupId === negative.scopeId;
}

/**
 * Approximation of Google Ads negative keyword matching for Search:
 * case-insensitive, no plural/close-variant/synonym expansion, broad = all
 * terms present in any order, phrase = contiguous in order, exact = identical.
 */
export function matchesNegative(query          , negative          )          {
  if (!query || !isValidNegative(negative) || !inScope(query, negative)) return false;
  const neg = negativeTokens(negative.text) ;
  const q = queryTokens(query.text);
  if (q.length === 0) return false;
  switch (negative.matchType) {
    case 'exact':
      return q.length === neg.length && neg.every((t, i) => q[i] === t);
    case 'phrase':
      for (let i = 0; i + neg.length <= q.length; i++) {
        if (neg.every((t, j) => q[i + j] === t)) return true;
      }
      return false;
    case 'broad': {
      const set = new Set(q);
      return neg.every((t) => set.has(t));
    }
    default:
      return false;
  }
}

function safeNumber(n        )         {
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Incremental effect of proposed negatives. Rows are de-duplicated by id
 * (first occurrence wins). Rows already blocked by existing negatives are
 * reported in alreadyBlockedIds and excluded from affected/cost/leads.
 */
export function simulateNegatives(
  queries            ,
  proposed            ,
  existing             = [],
)                   {
  const seen = new Set        ();
  const affectedIds           = [];
  const alreadyBlockedIds           = [];
  let costCents = 0;
  let qualifiedLeads = 0;
  for (const row of queries ?? []) {
    if (!row || seen.has(row.id)) continue;
    seen.add(row.id);
    if (existing.some((n) => matchesNegative(row, n))) {
      alreadyBlockedIds.push(row.id);
    } else if (proposed.some((n) => matchesNegative(row, n))) {
      affectedIds.push(row.id);
      costCents += safeNumber(row.costCents);
      qualifiedLeads += safeNumber(row.qualifiedLeads);
    }
  }
  return { affectedIds, alreadyBlockedIds, costCents, qualifiedLeads };
}

/**
 * Conservative policy: only valid, ad-group-scoped, exact-match negatives are
 * eligible for automatic execution. Pure predicate; performs no writes.
 */
export function isExecutableAdGroupNegative(negative          )          {
  return isValidNegative(negative) && negative.scope === 'adGroup' && negative.matchType === 'exact';
}
