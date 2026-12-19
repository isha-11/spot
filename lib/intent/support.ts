import type { Finding, IntentInput } from './contracts';

/**
 * Deterministic check that an `exclude` finding cites a business fact which
 * explicitly excludes what this query asks for. It never reads `reason`, the
 * metrics, or anything outside the input, and it makes no model calls.
 *
 * Supported shapes of evidence (a cited business fact sentence):
 *  1. Explicit negation: "Does not offer barista training or courses."
 *     The negated object is split into alternatives (or / and / commas). An
 *     alternative supports the exclusion only when ALL of its distinctive
 *     terms appear in the query (synonyms folded, see GROUPS).
 *  2. Exclusive boundary: "Sells only to cafes.", "Sells only in the United
 *     States." The query must contain a known contrast of an allowed term
 *     (see CONTRAST) and none of the allowed terms.
 *  3. Owner clarification: `answered the question "Q" with: No. ...`. A bare
 *     "No" negates the question's object; a "Yes" answer never supports.
 *
 * Never supports: positive descriptions, absent facts, hedged statements
 * (typically, except, currently, ...), attribute negations such as "no setup
 * fee", unrelated citations, or a query that a positive fact, ad or page
 * affirms on the same topic.
 *
 * Known limitations: keyword overlap with a small synonym table, not
 * understanding. It misses paraphrases outside GROUPS (false "unsupported",
 * which only downgrades to investigate), and a mixed query such as "home
 * office espresso machine" can still match a "no home machines" fact. Only
 * contrasts listed in CONTRAST are recognised for "only" facts, so "only
 * B2B" does not by itself exclude a "nonprofit" query.
 */

const GROUPS: string[][] = [
  ['home', 'residential', 'household', 'house', 'domestic', 'consumer', 'kitchen', 'apartment'],
  ['job', 'hiring', 'hire', 'career', 'employment', 'vacancy', 'recruit', 'recruitment'],
  ['training', 'lesson', 'class', 'certification', 'tutorial'],
  ['refurbished', 'reconditioned', 'secondhand', 'preowned', 'used', 'renewed'],
  ['us', 'usa', 'america', 'american', 'united', 'states'],
  ['commercial', 'business', 'b2b', 'enterprise', 'wholesale'],
  ['abroad', 'canada', 'uk', 'europe', 'australia', 'international', 'overseas', 'mexico', 'india', 'worldwide', 'global'],
  ['nonprofit', 'charity', 'ngo'],
];
const CANON = new Map<string, string>();
for (const g of GROUPS) for (const t of g) CANON.set(t, g[0]!);

const CONTRAST: Record<string, string[]> = {
  commercial: ['home'],
  home: ['commercial'],
  new: ['refurbished'],
  refurbished: ['new'],
  us: ['abroad'],
};

const STOP = new Set(
  (
    'a an the and or of to in on at by for from with through as is are was be been being do does did have has had ' +
    'we our us you your it its this that these those any all also can will would should may might could ' +
    'sell sells selling sold offer offers offering provide provides providing serve serves serving ' +
    'carry carries stock stocks support supports handle handles ' +
    'business company customer customers client clients product products service services item items unit units ' +
    'machine machines equipment ad ads advert listing listings option options available currently ' +
    'not never cannot no none nothing neither nor n t only exclusively solely just'
  ).split(' '),
);
const MARKERS = new Set(['not', 'never', 'cannot', 'no', 'none', 'nothing', 'neither', 'nor']);
const HEDGES = new Set(
  (
    'but however although though except unless sometimes occasionally rarely seldom usually generally typically ' +
    'mostly mainly primarily currently temporarily until soon planned plans planning considering exploring yet ' +
    'formerly previously limited depends depending some certain most many few partially partly request upon ' +
    'probably maybe perhaps likely'
  ).split(' '),
);
const ATTRIBUTE = new Set(
  'fee fees charge charges cost costs deposit deposits contract contracts commitment commitments obligation hassle risk surcharge surcharges delay delays minimum minimums'.split(
    ' ',
  ),
);

function stem(t: string): string {
  let s = t;
  if (s.length > 5 && s.endsWith('ing')) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith('ies')) s = `${s.slice(0, -3)}y`;
  else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
  return s;
}

function rawTokens(text: string): string[] {
  const t = text
    .toLowerCase()
    .replace(/can['’]t/g, 'cannot')
    .replace(/n['’]t\b/g, ' not')
    .replace(/['’]s\b/g, '')
    .replace(/\bno longer\b/g, 'not');
  return t.match(/[a-z0-9]+|[,/]/g) ?? [];
}

function canon(t: string): string {
  const s = stem(t);
  return CANON.get(t) ?? CANON.get(s) ?? s;
}

function sentences(text: string): string[] {
  return text
    .split(/[.!?;\n]+(?:\s+|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

interface Ctx {
  nameTokens: Set<string>;
}

function context(input: IntentInput): Ctx {
  const nameTokens = new Set(rawTokens(input.business.name).map(canon));
  return { nameTokens };
}

function alternatives(tokens: string[], ctx: Ctx): string[][] {
  const alts: string[][] = [];
  let cur: string[] = [];
  const flush = (): void => {
    if (cur.length > 0) alts.push([...new Set(cur)]);
    cur = [];
  };
  for (const t of tokens) {
    if (t === 'and' || t === 'or' || t === ',' || t === '/') {
      flush();
      continue;
    }
    if (STOP.has(t) || MARKERS.has(t)) continue;
    const c = canon(t);
    if (ctx.nameTokens.has(c)) continue;
    cur.push(c);
  }
  flush();
  return alts;
}

interface Statement {
  kind: 'negation' | 'only';
  alts: string[][];
}

/** Firm exclusion statements in one sentence, or [] if hedged or not an exclusion. */
function statementsOf(sentence: string, ctx: Ctx): Statement[] {
  const toks = rawTokens(sentence);
  if (toks.some((t) => HEDGES.has(t))) return [];
  if (toks.some((t, i) => t === 'not' && toks[i + 1] === 'only')) return [];
  const mi = toks.findIndex((t) => MARKERS.has(t));
  const oi = toks.findIndex((t) => t === 'only' || t === 'exclusively' || t === 'solely');
  if (mi >= 0) {
    const obj = toks.slice(mi + 1);
    if (obj.some((t) => ATTRIBUTE.has(t) || ATTRIBUTE.has(stem(t)))) return [];
    if (oi >= 0) return [];
    const alts = alternatives(obj, ctx);
    return alts.length > 0 ? [{ kind: 'negation', alts }] : [];
  }
  if (oi >= 0) {
    const after = toks.slice(oi + 1);
    const picked = alternatives(after.length > 0 ? after : toks.slice(0, oi), ctx);
    return picked.some((a) => a.length > 0) ? [{ kind: 'only', alts: picked }] : [];
  }
  return [];
}

const CLARIFICATION = /answered the question\s+["“](.+?)["”]\s+with:\s*(.*)$/is;

/** One assertion of a fact: its exclusion statements and, if any, its positive text. */
interface Unit {
  stmts: Statement[];
  positive: string | null;
}

function sentenceUnits(text: string, ctx: Ctx): Unit[] {
  return sentences(text).map((s) => ({ stmts: statementsOf(s, ctx), positive: s }));
}

/**
 * Splits a fact into units. The question of an owner clarification is never a
 * positive assertion itself: it only becomes one through a bare "Yes", and it
 * only becomes an exclusion through a bare "No".
 */
function factUnits(text: string, ctx: Ctx): Unit[] {
  const m = CLARIFICATION.exec(text.trim());
  if (!m) return sentenceUnits(text, ctx);
  const question = m[1]!;
  const answer = m[2]!.trim();
  const yn = /^(yes|no)\b[\s,.!:-]*/i.exec(answer);
  if (!yn) return sentenceUnits(answer, ctx);
  const rest = answer.slice(yn[0].length);
  const units = sentenceUnits(rest, ctx);
  const restToks = rawTokens(rest);
  const bare = restToks.every((t) => STOP.has(t) || MARKERS.has(t)) && !restToks.some((t) => HEDGES.has(t));
  if (!bare) return units;
  if (yn[1]!.toLowerCase() === 'yes') return [...units, { stmts: [], positive: question }];
  const qt = rawTokens(question);
  const ok =
    /^(does|do|did|is|are|will|can)$/.test(qt[0] ?? '') && !qt.some((t) => MARKERS.has(t) || t === 'only' || HEDGES.has(t));
  const alts = ok ? alternatives(qt.slice(1), ctx) : [];
  return [...units, { stmts: alts.length > 0 ? [{ kind: 'negation' as const, alts }] : [], positive: null }];
}

function matches(st: Statement, query: Set<string>): string[] | null {
  if (st.kind === 'negation') {
    for (const a of st.alts) if (a.length > 0 && a.every((t) => query.has(t))) return a;
    return null;
  }
  const allowed = new Set(st.alts.flat());
  for (const t of allowed) if (query.has(t)) return null;
  for (const t of allowed) {
    const hit = (CONTRAST[t] ?? []).filter((c) => query.has(c));
    if (hit.length > 0) return hit;
  }
  return null;
}

const DISCONTINUED = [
  /\b(?:was|were|been|is|are|got|now|permanently|officially|since)\s+(?:\w+\s+)?(?:discontinued|retired|phased out|withdrawn|ceased)\b/,
  /\b(?:we|has|have|had|they|business|company)\s+(?:\w+\s+){0,2}?(?:discontinued|retired|ceased|phased out|stopped (?:selling|offering|making|producing|carrying|stocking))\b/,
  /\b(?:out of production|end[- ]of[- ]life)\b/,
];
const STILL_AVAILABLE =
  /\b(?:still|but|however|except|although|though|while|whereas|relaunch\w*|reintroduc\w*|return\w*|back|again|will|soon|planned|plans|upcoming|being|going|about|scheduled|before|until|partly|partially|some|certain)\b/;

const NEGATION = /\b(?:not|never|no|none|cannot|neither|nor)\b|n['’]t\b/;
const DISC_WORD = /^(?:discontinu|retire|cease|phase)/;
const NEGATED_DISCONTINUATION = /\b(?:not|never|n['’]t)\s+(?:\w+\s+){0,2}?(?:discontinued|retired|ceased|phased out)\b/;
const CLAUSE_SPLIT = /,|;|\band\b|\bbut\b|\bwhile\b|\bwhereas\b/;

/** A clause that clearly says something is no longer sold. Negated, mixed or future wording is not. */
function discontinued(text: string): boolean {
  const t = text.toLowerCase();
  return DISCONTINUED.some((r) => r.test(t)) && !NEGATION.test(t) && !STILL_AVAILABLE.test(t);
}

/**
 * Tokens of a positive assertion, or null if there is none. Clauses that clearly
 * say something was discontinued are dropped; the rest of the sentence still
 * counts, so "X was discontinued and Y is available" keeps affirming Y. A
 * negated discontinuation ("never discontinued X") affirms that X is still sold.
 */
function isPositive(text: string): string[] | null {
  const lower = text.toLowerCase();
  if (NEGATED_DISCONTINUATION.test(lower)) {
    const toks = rawTokens(text).filter((t) => !MARKERS.has(t) && !DISC_WORD.test(t));
    return toks.some((t) => t === 'only' || t === 'exclusively' || t === 'solely') ? null : toks.map(canon);
  }
  if (DISCONTINUED.some((r) => r.test(lower)) && !STILL_AVAILABLE.test(lower)) {
    const kept = lower.split(CLAUSE_SPLIT).filter((c) => c.trim() && !discontinued(c));
    if (kept.length === 0) return null;
    return isPositiveClauses(kept.join(' , '));
  }
  return isPositiveClauses(text);
}

function isPositiveClauses(text: string): string[] | null {
  const toks = rawTokens(text);
  if (toks.some((t) => MARKERS.has(t) || t === 'only' || t === 'exclusively' || t === 'solely')) return null;
  return toks.map(canon);
}

/**
 * One support hit: the exclusion statement of one unit of one fact, with the
 * terms it matched. Contradiction is judged per hit against every other
 * positive assertion (other facts, other sentences of the same fact, the
 * query's ad and page), never against the union of all hits.
 */
interface Hit {
  factId: string;
  unit: number;
  matched: string[];
}

function contradiction(input: IntentInput, f: Finding, units: Map<string, Unit[]>, hit: Hit): string | null {
  const q = input.queries.find((x) => x.id === f.queryId)!;
  const ad = input.ads.find((a) => a.id === q.adId);
  const page = ad ? input.pages.find((p) => p.id === ad.pageId) : undefined;
  const texts: Array<[string, string]> = [];
  for (const [id, us] of units) {
    us.forEach((u, i) => {
      if (u.positive !== null && !(id === hit.factId && i === hit.unit)) texts.push([id, u.positive]);
    });
  }
  if (ad) for (const s of sentences(`${ad.headline}. ${ad.description}`)) texts.push([ad.id, s]);
  if (page) for (const s of sentences(`${page.title}. ${page.body}`)) texts.push([page.id, s]);
  for (const [id, text] of texts) {
    const have = isPositive(text);
    if (have && hit.matched.every((t) => have.includes(t))) return id;
  }
  return null;
}

/**
 * Structured support verdict. `no_match` means the cited facts contain no
 * statement lexically matching the query and nothing affirms it either; only
 * that case may be resolved by an independent semantic verifier.
 */
export type Support =
  | { kind: 'supported' }
  | { kind: 'no_match'; message: string }
  | { kind: 'contradiction'; message: string }
  | { kind: 'invalid'; message: string };

export function exclusionSupport(input: IntentInput, f: Finding): Support {
  if (f.decision !== 'exclude') return { kind: 'supported' };
  const q = input.queries.find((x) => x.id === f.queryId);
  if (!q) return { kind: 'invalid', message: `unknown query ${f.queryId}` };
  const ctx = context(input);
  const units = new Map<string, Unit[]>();
  for (const fact of input.business.facts) units.set(fact.id, factUnits(fact.text, ctx));
  const cited = new Set(f.factIds);
  if (!input.business.facts.some((x) => cited.has(x.id))) {
    return { kind: 'invalid', message: 'no business fact cited for exclusion' };
  }
  const query = new Set(rawTokens(q.text).map(canon));

  const hits: Hit[] = [];
  for (const fact of input.business.facts) {
    if (!cited.has(fact.id)) continue;
    units.get(fact.id)!.forEach((u, i) => {
      for (const st of u.stmts) {
        const matched = matches(st, query);
        if (matched) hits.push({ factId: fact.id, unit: i, matched });
      }
    });
  }
  if (hits.length === 0) {
    const message = 'cited business facts do not explicitly exclude this query';
    const own = [...query].filter((t) => !STOP.has(t) && !MARKERS.has(t) && !ctx.nameTokens.has(t));
    if (own.length === 0) return { kind: 'invalid', message };
    const texts: string[] = [];
    for (const us of units.values()) for (const u of us) if (u.positive !== null) texts.push(u.positive);
    const ad = input.ads.find((a) => a.id === q.adId);
    const page = ad ? input.pages.find((p) => p.id === ad.pageId) : undefined;
    if (ad) texts.push(...sentences(`${ad.headline}. ${ad.description}`));
    if (page) texts.push(...sentences(`${page.title}. ${page.body}`));
    for (const text of texts) {
      const have = isPositive(text);
      if (have && own.every((t) => have.includes(t))) {
        return { kind: 'contradiction', message: `${message}, and other evidence appears to affirm this query` };
      }
    }
    return { kind: 'no_match', message };
  }
  for (const h of hits) {
    const other = contradiction(input, f, units, h);
    if (other) {
      return { kind: 'contradiction', message: `${other} appears to affirm this query, contradicting ${h.factId}` };
    }
  }
  return { kind: 'supported' };
}

/** null means the exclusion is supported by an explicit cited business fact. */
export function exclusionIssue(input: IntentInput, f: Finding): string | null {
  const s = exclusionSupport(input, f);
  return s.kind === 'supported' ? null : s.message;
}
