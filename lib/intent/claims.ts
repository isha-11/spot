import type { Finding, IntentInput } from './contracts';

/**
 * Claim grounding for model prose (Finding.reason / Finding.question).
 *
 * claimIssue returns null when the prose is acceptable, otherwise a short
 * message naming the offending claim. It replaces a blanket "no digits" rule:
 *
 *  - literal identifiers (B2B, B2C, ...) and any alphanumeric identifier that
 *    appears verbatim in the cited text are allowed;
 *  - "24/7" is allowed only when a cited source says it;
 *  - a number is a *metric assertion* when it carries a metric unit (clicks,
 *    qualified leads, days/weeks, currency, cents). Metric assertions are
 *    checked ONLY against the typed stats of the finding's own query
 *    (costCents is treated as cents of one unspecified currency; $5, 5 dollars
 *    and 500 cents all mean costCents === 500). Text in the evidence is never
 *    accepted as proof of a metric, so "10 clicks" in a page body cannot
 *    launder a wrong click count;
 *  - any other number (measurement, product name, version) must sit next to
 *    the same neighbouring word in a CITED source or the finding's own query
 *    text, e.g. "iPhone 15" or "40 gallon". A matching number elsewhere in
 *    uncited evidence, or the same number next to a different word, is not
 *    enough;
 *  - percentages, rates, impressions, conversions, per-click costs, bare
 *    numbers after a money word, forecasts and savings promises are rejected;
 *  - save/guarantee/refund/ROI words are fine when they come from the cited
 *    text or the query (e.g. query "save the date cards") and the clause makes
 *    no promise about money.
 *
 * Limitations: this is lexical and conservative, not semantic proof. It
 * cannot tell whether a grounded number is used truthfully, only that the
 * same number/word pair is in the cited text. It accepts false rejections
 * (e.g. "3 sink repair clicks" style phrasings, ASCII digits only) over false
 * acceptances, and handles English only.
 */

const STOP = new Set(
  'the a an of and in on to for with at by is are was were has had have over about only just than or as it this that from into per'.split(' '),
);
const FILLER = new Set(
  'total paid recorded organic unique separate ad more extra additional new real actual so far qualified'.split(' '),
);
const GLUE = new Set(['of', 'was', 'were', 'is', 'are', 'at', 'to', 'about', 'around', 'roughly', 'only', 'just']);
const LITERAL_IDS = new Set(['b2b', 'b2c', 'b2g', 'c2c', 'p2p', 'g2g']);

const CLICK_UNITS = new Set(['click', 'clicks']);
const LEAD_UNITS = new Set(['lead', 'leads']);
const DAY_UNITS = new Set(['day', 'days']);
const WEEK_UNITS = new Set(['week', 'weeks']);
const DOLLAR_UNITS = new Set(['dollar', 'dollars', 'usd', 'eur', 'euro', 'euros', 'gbp', 'pound', 'pounds', 'bucks']);
const CENT_UNITS = new Set(['cent', 'cents']);
const PERCENT_UNITS = new Set(['percent', 'pct', 'percentage']);
const BAD_UNITS = new Set([
  'impression', 'impressions', 'conversion', 'conversions', 'visit', 'visits', 'visitor', 'visitors',
  'ctr', 'cpc', 'cpa', 'roas', 'roi', 'rate', 'ratio',
]);
const MONEY_WORDS = new Set(['spend', 'spent', 'cost', 'costs', 'costing', 'paid', 'pay', 'budget', 'charged']);
const MULT: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, bn: 1e9, billion: 1e9, hundred: 100 };
const NUM_WORDS: Record<string, number> = {
  zero: 0, no: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100,
};
const VAGUE_MULTIPLE = /\b(half|double|doubled|twice|triple|tripled|dozens?|hundreds|thousands|millions|\w+-?fold|per ?cent|percent(?:age)?s?)\b/i;
const METRIC_CONTEXT = /\b(spend|spent|cost|costs|clicks?|leads?|budget|conversions?|impressions?|traffic|waste[ds]?|rate|ctr|cpc|roi|revenue)\b/i;
const OBSERVATION = /\b(observed|observation|data|so far|since|past|last|window|tracked|recorded)\b/i;

const SAVINGS_WORD = /\b(sav(?:e|es|ed|ing|ings)|guarantee[sd]?|refund(?:s|ed)?|roi|pay(?:s)? for itself|break-?even|return on (?:ad )?spend)\b/i;
const MONEY_CTX = /\b(money|spend|spending|budget|costs?|dollars?|cents?|waste[ds]?|wasted|cash|revenue|profit|expenses?)\b|\p{Sc}/iu;
const PROMISE_CTX = /\b(will|would|could|can|may|might|should|going to|expected|likely|ensures?|definitely|certainly|always|you|your|we|us)\b/i;
const FORECAST = /\b(will|would|could|can|should|going to|expected to|likely to|projected to|estimated to|helps?(?: you)?(?: to)?)\s+(?:\w+\s+){0,2}?(cut|reduce|lower|recover|reclaim|eliminate|stop|prevent|avoid|free up|trim|minimi[sz]e)\b[^.;!?]*\b(spend|costs?|budget|waste|wasted|money|dollars|expenses?|cpc)\b/i;

type Tok =
  | { t: 'w'; s: string }
  | { t: 'n'; v: number | null; glued?: string }
  | { t: 'id'; s: string }
  | { t: 'sym'; s: string };

const norm = (s: string) => s.normalize('NFKC').toLowerCase();

function parseNum(raw: string): number | null {
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(raw)) return Number(raw.replace(/,/g, ''));
  if (/^\d+(\.\d+)?$/.test(raw)) return Number(raw);
  return null;
}

function clausesOf(text: string): string[] {
  return text.split(/[.!?;]+(?=\s|$)|\n+/).map((c) => c.trim()).filter(Boolean);
}

function tokenize(clause: string): Tok[] {
  const out: Tok[] = [];
  const chunks = clause.match(/\p{Sc}|¢|%|[\p{L}\p{N}][\p{L}\p{N}'’.,]*[\p{L}\p{N}]|[\p{L}\p{N}]|\S/gu) ?? [];
  for (const chunk of chunks) {
    if (/^(\p{Sc}|¢|%)$/u.test(chunk)) { out.push({ t: 'sym', s: chunk }); continue; }
    if (!/[\p{L}\p{N}]/u.test(chunk)) continue;
    const bare = parseNum(chunk);
    if (bare !== null || /^\d[\d.,]*$/.test(chunk)) { out.push({ t: 'n', v: bare }); continue; }
    for (const part of chunk.split(/[-–/]/).filter(Boolean)) {
      if (/^\d+(?:[.,]\d+)*$/.test(part)) out.push({ t: 'n', v: parseNum(part) });
      else if (/\p{N}/u.test(part)) {
        const g = /^(\d+(?:\.\d+)?)(\p{L}+)$/u.exec(part);
        if (g) out.push({ t: 'n', v: Number(g[1]), glued: g[2] });
        else out.push({ t: 'id', s: part.replace(/['’]s$/, '') });
      } else out.push({ t: 'w', s: part.replace(/['’]s$/, '') });
    }
  }
  return out;
}

const CYCLE_BEFORE = new Set(['sales', 'sale', 'buying', 'purchase', 'typical', 'average', 'usual', 'long', 'cycle', 'a', 'the', 'our', 'business', 'length', 'of', 'is', 'was', 'at', 'to', 'about', 'around', 'roughly', 'only', 'just']);

/** True when the number at toks[i] is a duration that directly modifies "cycle" (e.g. "3-day sales cycle", "cycle of 3 days"). */
function cycleAdjacent(toks: Tok[], i: number): boolean {
  const tk = toks[i] as Extract<Tok, { t: 'n' }>;
  let j = i + 1;
  if (!tk.glued) {
    if (!unitOf(word(toks[j]) ?? '')) return false;
    j++;
  }
  const after: string[] = [];
  for (; j < toks.length && after.length < 3; j++) {
    const w = word(toks[j]);
    if (!w) break;
    after.push(w);
  }
  if (after.length > 0 && OBSERVATION_WORD.test(after[0])) return false;
  for (const w of after) {
    if (w === 'cycle') return true;
    if (!['sales', 'sale', 'buying', 'purchase', 'typical', 'average'].includes(w)) break;
  }
  for (let k = i - 1, n = 0; k >= 0 && n < 5; k--, n++) {
    const w = word(toks[k]);
    if (!w || !CYCLE_BEFORE.has(w)) return false;
    if (w === 'cycle') return true;
  }
  return false;
}

const OBSERVATION_WORD = /^(observed|observation|observations|data|tracked|recorded|window|so|far|since|past|last)$/;

const word = (t: Tok | undefined): string | undefined => (t && t.t === 'w' ? t.s : undefined);

function neighbours(toks: Tok[], i: number): { prev?: string; next?: string } {
  let prev: string | undefined;
  let next: string | undefined;
  for (let j = i - 1; j >= 0 && prev === undefined; j--) {
    const w = word(toks[j]);
    if (w) prev = w;
    else if (toks[j].t === 'id') break;
  }
  for (let j = i + 1; j < toks.length && next === undefined; j++) {
    const w = word(toks[j]);
    if (w) next = w;
    else if (toks[j].t === 'id') break;
  }
  return { prev, next };
}

interface Seen { v: number | null; prev?: string; next?: string }

function indexSource(text: string, seen: Seen[], ids: Set<string>, raw: string[]): void {
  const n = norm(text);
  raw.push(n);
  for (const c of clausesOf(n)) {
    const toks = tokenize(c);
    toks.forEach((tk, i) => {
      if (tk.t === 'id') ids.add(tk.s);
      if (tk.t === 'n') {
        const nb = neighbours(toks, i);
        seen.push({ v: tk.v, prev: nb.prev, next: tk.glued ?? nb.next });
      }
    });
    for (const m of c.match(/[\p{L}\p{N}]*\p{L}[\p{L}\p{N}]*\d[\p{L}\p{N}]*|\d[\p{L}\p{N}]*\p{L}[\p{L}\p{N}]*/gu) ?? []) ids.add(m);
  }
}

function sourceText(input: IntentInput, id: string): string[] {
  const out: string[] = [];
  for (const f of input.business.facts) if (f.id === id) out.push(f.text);
  for (const q of input.queries) if (q.id === id) out.push(q.text);
  for (const a of input.ads) if (a.id === id) out.push(a.headline, a.description);
  for (const p of input.pages) if (p.id === id) out.push(p.title, p.body);
  return out;
}

const good = (w: string | undefined) => !!w && !STOP.has(w);

function grounded(seen: Seen[], v: number | null, prev?: string, next?: string): boolean {
  if (v === null) return false;
  return seen.some(
    (s) => s.v === v && ((good(next) && s.next === next) || (good(prev) && s.prev === prev)),
  );
}

type Unit = 'clicks' | 'leads' | 'days' | 'weeks' | 'dollars' | 'cents' | 'percent' | 'bad' | 'moneyBare' | null;

function unitOf(w: string): Unit {
  if (CLICK_UNITS.has(w)) return 'clicks';
  if (LEAD_UNITS.has(w)) return 'leads';
  if (DAY_UNITS.has(w)) return 'days';
  if (WEEK_UNITS.has(w)) return 'weeks';
  if (DOLLAR_UNITS.has(w)) return 'dollars';
  if (CENT_UNITS.has(w)) return 'cents';
  if (PERCENT_UNITS.has(w)) return 'percent';
  if (BAD_UNITS.has(w)) return 'bad';
  return null;
}

/** Finds the unit of toks[i]: following words first, then a preceding metric noun. */
function findUnit(toks: Tok[], i: number, v: number | null): { unit: Unit; v: number | null } {
  const a = toks[i - 1];
  const b = toks[i + 1];
  if (a?.t === 'sym' && a.s !== '%') return { unit: a.s === '¢' ? 'cents' : 'dollars', v };
  if (b?.t === 'sym') return { unit: b.s === '%' ? 'percent' : b.s === '¢' ? 'cents' : 'dollars', v };
  const tk = toks[i] as Extract<Tok, { t: 'n' }>;
  let j = i + 1;
  let val = v;
  const first = tk.glued ?? word(toks[j]);
  if (first && MULT[first] !== undefined && val !== null) {
    val *= MULT[first];
    if (!tk.glued) j++;
    else return { unit: null, v: val };
  } else if (tk.glued) {
    const u = unitOf(tk.glued);
    return { unit: u, v: val };
  }
  for (let fill = 0; j < toks.length && fill <= 2; j++) {
    const w = word(toks[j]);
    if (!w) {
      if (toks[j].t === 'sym') return { unit: toks[j].t === 'sym' && (toks[j] as { s: string }).s === '%' ? 'percent' : null, v: val };
      break;
    }
    const u = unitOf(w);
    if (u) return { unit: u, v: val };
    if (!FILLER.has(w)) break;
    fill++;
  }
  let k = i - 1;
  for (let g = 0; k >= 0 && g <= 2; k--) {
    const w = word(toks[k]);
    if (!w) break;
    if (CLICK_UNITS.has(w)) return { unit: 'clicks', v: val };
    if (LEAD_UNITS.has(w)) return { unit: 'leads', v: val };
    if (MONEY_WORDS.has(w)) return { unit: 'moneyBare', v: val };
    if (!GLUE.has(w)) break;
    g++;
  }
  return { unit: null, v: val };
}

function checkNumber(
  toks: Tok[], i: number, clause: string, q: IntentInput['queries'][number] | undefined, input: IntentInput, seen: Seen[],
): string | null {
  const tk = toks[i] as Extract<Tok, { t: 'n' }>;
  const label = `"${clause.length > 60 ? clause.slice(0, 60) + '…' : clause}"`;
  if (tk.v === null) return `ambiguous numeral in ${label}`;
  const { unit, v } = findUnit(toks, i, tk.v);
  const nb = neighbours(toks, i);
  const stat = (name: string, want: number | undefined): string | null =>
    q === undefined || want === undefined || v !== want ? `${name} claim in ${label} does not match this query's recorded ${name}` : null;
  switch (unit) {
    case 'clicks': return stat('clicks', q?.clicks);
    case 'leads': return stat('qualified leads', q?.qualifiedLeads);
    case 'cents': return stat('cost', q?.costCents);
    case 'dollars':
      return q !== undefined && v !== null && Math.round(v * 100) === q.costCents && Math.abs(v * 100 - q.costCents) < 1e-6
        ? null
        : `cost claim in ${label} does not match this query's recorded cost in currency units`;
    case 'weeks':
      if (cycleAdjacent(toks, i)) {
        return v !== null && v * 7 === input.business.salesCycleDays ? null : `sales cycle claim in ${label} does not match the business sales cycle`;
      }
      if (q !== undefined && v !== null && v * 7 === q.daysObserved) return null;
      return `duration claim in ${label} does not match observed days`;
    case 'days': {
      if (cycleAdjacent(toks, i)) {
        return v === input.business.salesCycleDays ? null : `sales cycle claim in ${label} does not match the business sales cycle`;
      }
      if (q !== undefined && v === q.daysObserved) return null;
      if (!OBSERVATION.test(clause) && grounded(seen, v, nb.prev, nb.next ?? tk.glued)) return null;
      return `days claim in ${label} does not match observed days or cited text`;
    }
    case 'percent':
      if (!METRIC_CONTEXT.test(clause) && grounded(seen, v, nb.prev, nb.next)) return null;
      return `unverifiable percentage in ${label}`;
    case 'bad': return `unsupported metric in ${label}`;
    case 'moneyBare': return `ambiguous amount without a unit in ${label}`;
    default:
      return grounded(seen, v, nb.prev, nb.next ?? tk.glued) ? null : `ungrounded number in ${label}`;
  }
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Matches one exact source id (optionally possessive), never as part of a longer token. */
function refPattern(id: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}_-])${escapeRe(id)}(?:['’]s)?(?![\\p{L}\\p{N}_-])`, 'giu');
}

function checkClause(
  clause: string, q: IntentInput['queries'][number] | undefined, input: IntentInput, seen: Seen[],
  ids: Set<string>, ground: string, refs: string[],
): string | null {
  const c = norm(clause);
  const quoted = `"${clause.length > 60 ? clause.slice(0, 60) + '…' : clause}"`;
  if (FORECAST.test(c)) return `savings forecast in ${quoted}`;
  const sw = SAVINGS_WORD.exec(c);
  if (sw) {
    const inSource = ground.includes(sw[1].replace(/\s+/g, ' ')) || new RegExp(`\\b${sw[1].slice(0, Math.max(3, sw[1].length - 2))}`).test(ground);
    if (!inSource) return `savings or guarantee claim in ${quoted}`;
    if (MONEY_CTX.test(c) && PROMISE_CTX.test(c)) return `savings or guarantee promise in ${quoted}`;
  }
  let text = c;
  for (const m of text.match(/24\s*[/x×]\s*7/g) ?? []) {
    if (!ground.replace(/\s+/g, '').includes(m.replace(/\s+/g, ''))) return `ungrounded 24/7 claim in ${quoted}`;
  }
  text = text.replace(/24\s*[/x×]\s*7/g, ' ').split(input.asOf).join(' ');
  for (const id of refs) text = text.replace(refPattern(norm(id)), ' ');
  const toks = tokenize(text);
  if (VAGUE_MULTIPLE.test(text) && METRIC_CONTEXT.test(text) && !/\b(no|zero)\b/.test(text)) {
    return `vague numerical claim in ${quoted}`;
  }
  for (let i = 0; i < toks.length; i++) {
    const tk = toks[i];
    if (tk.t === 'id') {
      if (LITERAL_IDS.has(tk.s) || ids.has(tk.s)) continue;
      return `ungrounded identifier "${tk.s}" in ${quoted}`;
    }
    if (tk.t === 'n') {
      const bad = checkNumber(toks, i, clause, q, input, seen);
      if (bad) return bad;
    } else if (tk.t === 'w' && NUM_WORDS[tk.s] !== undefined) {
      const synthetic: Tok = { t: 'n', v: NUM_WORDS[tk.s] };
      const copy = toks.slice();
      copy[i] = synthetic;
      const { unit } = findUnit(copy, i, NUM_WORDS[tk.s]);
      if (unit !== null && unit !== 'moneyBare') {
        const bad = checkNumber(copy, i, clause, q, input, seen);
        if (bad) return bad;
      }
    }
  }
  return null;
}

/** Returns null when the finding's prose is safe, otherwise a short problem description. */
export function claimIssue(input: IntentInput, f: Finding): string | null {
  const q = input.queries.find((x) => x.id === f.queryId);
  const seen: Seen[] = [];
  const ids = new Set<string>();
  const raw: string[] = [];
  const texts = new Set<string>();
  for (const id of [f.queryId, ...f.factIds]) for (const t of sourceText(input, id)) texts.add(t);
  for (const t of texts) indexSource(t, seen, ids, raw);
  const ground = raw.join(' \n ');
  const refs = [f.queryId, ...f.factIds].filter((id, k, a) => a.indexOf(id) === k && /\p{L}/u.test(id) && sourceText(input, id).length > 0);
  const parts: Array<['reason' | 'question', string | undefined]> = [['reason', f.reason], ['question', f.question]];
  for (const [label, text] of parts) {
    if (!text) continue;
    for (const clause of clausesOf(text.normalize('NFKC'))) {
      const bad = checkClause(clause, q, input, seen, ids, ground, refs);
      if (bad) return `${label}: ${bad}`;
    }
  }
  return null;
}
