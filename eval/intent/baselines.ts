import type { Finding, IntentInput } from '../../lib/intent/contracts';

type Query = IntentInput['queries'][number];

const LEGACY_MIN_DAYS = 14;
const LEGACY_MIN_CLICKS = 30;

/**
 * Legacy-inspired rule: a query with enough days and clicks but no qualified
 * leads is wasted spend. Differences from the legacy scorer are listed in
 * docs/intent-baselines.md. Never emits mismatch or investigate.
 */
export function thresholdBaseline(input: IntentInput): Finding[] {
  return input.queries.map((q): Finding => {
    if (q.qualifiedLeads > 0) {
      return { queryId: q.id, decision: 'keep', reason: `Query has ${q.qualifiedLeads} qualified lead(s).`, factIds: [q.id] };
    }
    if (q.daysObserved >= LEGACY_MIN_DAYS && q.clicks >= LEGACY_MIN_CLICKS) {
      return {
        queryId: q.id,
        decision: 'exclude',
        reason: `No qualified leads after ${q.daysObserved} days and ${q.clicks} clicks (thresholds ${LEGACY_MIN_DAYS} days, ${LEGACY_MIN_CLICKS} clicks).`,
        factIds: [q.id],
      };
    }
    return {
      queryId: q.id,
      decision: 'wait',
      reason: `Below ${LEGACY_MIN_DAYS} days or ${LEGACY_MIN_CLICKS} clicks with no qualified leads.`,
      factIds: [q.id],
    };
  });
}

// ---------------------------------------------------------------- dictionary

const STOPWORDS = new Set(
  ('a an the and or of for to in on at by with from near me my we our us you your is are be do does did can will ' +
    'it its this that these those as if how what which who why when where best top cheap good new').split(' '),
);

const NEGATION_CUES = [
  /\bdo(?:es)? not\b/, /\bdon'?t\b/, /\bdoesn'?t\b/, /\bnever\b/, /\bnot\b/, /\bno\b/, /\bwithout\b/,
  /\bunable\b/, /\bexclud\w*/, /\bunavailable\b/, /\bunsupported\b/, /\bcannot\b/, /\bcan'?t\b/,
  /\bout of scope\b/,
];

/** Small generic synonym table; each group maps to its first member. */
const SYNONYM_GROUPS: string[][] = [
  ['repair', 'fix', 'mend', 'restore', 'restoration'],
  ['cost', 'price', 'pricing', 'rate', 'quote', 'estimate', 'fee'],
  ['buy', 'purchase', 'order', 'shop'],
  ['job', 'career', 'hire', 'hiring', 'employment', 'vacancy'],
  ['free', 'gratis', 'complimentary'],
  ['diy', 'tutorial', 'guide', 'howto'],
  ['lawyer', 'attorney', 'solicitor'],
  ['car', 'auto', 'automobile', 'vehicle'],
  ['house', 'home', 'residential', 'residence'],
  ['company', 'contractor', 'provider', 'firm', 'service'],
  ['install', 'installation', 'setup'],
  ['rent', 'rental', 'lease'],
  ['used', 'secondhand', 'preowned'],
  ['business', 'commercial', 'enterprise'],
  ['doctor', 'physician', 'clinic'],
];
const SYN = new Map<string, string>();
for (const g of SYNONYM_GROUPS) for (const w of g) if (!SYN.has(w)) SYN.set(w, g[0]);

function stem(w: string): string {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

function tokens(s: string): Set<string> {
  const out = new Set<string>();
  for (const raw of s.toLowerCase().split(/[^a-z0-9']+/)) {
    if (!raw || STOPWORDS.has(raw)) continue;
    const w = SYN.get(raw) ?? stem(raw);
    out.add(SYN.get(w) ?? w);
  }
  return out;
}

function isNegativeFact(text: string): boolean {
  const t = text.toLowerCase();
  return NEGATION_CUES.some((r) => r.test(t));
}

function stripNegation(text: string): string {
  let t = text.toLowerCase();
  for (const r of NEGATION_CUES) t = t.replace(new RegExp(r.source, 'g'), ' ');
  return t;
}

function shared(a: Set<string>, b: Set<string>): string[] {
  return [...a].filter((x) => b.has(x));
}

/** A fact matches when it shares at least half of the shorter token set. */
function overlap(qt: Set<string>, ft: Set<string>): string[] {
  const s = shared(qt, ft);
  if (s.length === 0) return [];
  return s.length / Math.min(qt.size, ft.size) >= 0.5 ? s : [];
}

interface FactMatch {
  id: string;
  shared: string[];
}

function bestMatch(ms: FactMatch[]): FactMatch | undefined {
  return ms.slice().sort((a, b) => b.shared.length - a.shared.length || a.id.localeCompare(b.id))[0];
}

function isMature(q: Query, salesCycleDays: number): boolean {
  const minDays = Math.min(Math.max(salesCycleDays, LEGACY_MIN_DAYS), 30);
  return q.daysObserved >= minDays && q.clicks >= 10;
}

/**
 * General purpose deterministic competitor: lexical overlap with business
 * facts, a generic synonym table, positive versus negative facts, maturity
 * scaled by sales cycle, ad and page coverage, ambiguity and lead protection.
 */
export function dictionaryBaseline(input: IntentInput): Finding[] {
  const pos: Array<{ id: string; t: Set<string> }> = [];
  const neg: Array<{ id: string; t: Set<string> }> = [];
  for (const f of input.business.facts) {
    const negative = isNegativeFact(f.text);
    (negative ? neg : pos).push({ id: f.id, t: tokens(negative ? stripNegation(f.text) : f.text) });
  }
  const ads = new Map(input.ads.map((a) => [a.id, a]));
  const pages = new Map(input.pages.map((p) => [p.id, p]));

  return input.queries.map((q): Finding => {
    const qt = tokens(q.text);
    const posM = pos.map((f) => ({ id: f.id, shared: overlap(qt, f.t) })).filter((m) => m.shared.length);
    const negM = neg.map((f) => ({ id: f.id, shared: overlap(qt, f.t) })).filter((m) => m.shared.length);
    const bp = bestMatch(posM);
    const bn = bestMatch(negM);
    const mature = isMature(q, input.business.salesCycleDays);
    const leads = q.qualifiedLeads > 0;

    const ad = ads.get(q.adId);
    const page = ad ? pages.get(ad.pageId) : undefined;
    const served = new Set<string>();
    if (ad) for (const t of tokens(`${ad.headline} ${ad.description}`)) served.add(t);
    if (page) for (const t of tokens(`${page.title} ${page.body}`)) served.add(t);
    const coverage = qt.size ? shared(qt, served).length / qt.size : 0;
    const pct = Math.round(coverage * 100);
    const cites = (...extra: Array<string | undefined>): string[] => {
      const ids = [q.id, ...extra, ad?.id, page?.id].filter((x): x is string => !!x);
      return [...new Set(ids)];
    };

    if (bn && bp && bn.shared.length === bp.shared.length) {
      return {
        queryId: q.id,
        decision: 'investigate',
        reason: `Query matches both offered fact ${bp.id} and excluded fact ${bn.id} equally.`,
        factIds: cites(bp.id, bn.id),
        question: 'Business facts conflict for this query. Which applies to it?',
      };
    }
    if (bn && (!bp || bn.shared.length > bp.shared.length)) {
      if (leads) {
        return {
          queryId: q.id,
          decision: 'investigate',
          reason: `Matches excluded business fact ${bn.id} but has ${q.qualifiedLeads} qualified lead(s); not excluding.`,
          factIds: cites(bn.id),
          question: 'This query matches something the business says it does not offer yet produced qualified leads. Is the fact outdated or are the leads mis-qualified?',
        };
      }
      return {
        queryId: q.id,
        decision: 'exclude',
        reason: `Query terms (${bn.shared.join(', ')}) match business fact ${bn.id} stating the business does not serve this intent.`,
        factIds: [q.id, bn.id],
      };
    }
    if (bp) {
      if (coverage >= 0.5) {
        return {
          queryId: q.id,
          decision: 'keep',
          reason: `Matches offered fact ${bp.id} and ad/page cover ${pct}% of query terms.`,
          factIds: cites(bp.id),
        };
      }
      if (!mature && !leads) {
        return {
          queryId: q.id,
          decision: 'wait',
          reason: `Relevant to ${bp.id} but ad/page coverage is low and evidence is immature (${q.daysObserved} days, ${q.clicks} clicks).`,
          factIds: cites(bp.id),
        };
      }
      return {
        queryId: q.id,
        decision: 'mismatch',
        reason: `Relevant to ${bp.id} but ad ${q.adId} and its page cover only ${pct}% of query terms.`,
        factIds: cites(bp.id),
      };
    }
    if (leads) {
      return {
        queryId: q.id,
        decision: 'keep',
        reason: `No fact matches but query has ${q.qualifiedLeads} qualified lead(s); protecting.`,
        factIds: [q.id],
      };
    }
    if (!mature) {
      return {
        queryId: q.id,
        decision: 'wait',
        reason: `No business fact matches and evidence is immature (${q.daysObserved} days, ${q.clicks} clicks).`,
        factIds: [q.id],
      };
    }
    return {
      queryId: q.id,
      decision: 'investigate',
      reason: 'No business fact clearly covers or excludes this intent.',
      factIds: [q.id],
      question: `Does the business want traffic for "${q.text}"?`,
    };
  });
}
