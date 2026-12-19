import { createHash } from 'node:crypto';
import { FindingSchema, IntentInputSchema, checkFindings, citableIds, type Finding, type IntentInput } from './contracts';
import { claimIssue } from './claims';
import { exclusionIssue } from './support';
import { isValidNegative, simulateNegatives, type Negative, type QueryRow } from './matching';

export interface GuardResult {
  findings: Finding[];
  blocked: Array<{ queryId: string; reason: string }>;
  /** One entry per decision the guard changed. Codes match eval/intent/score.ts INTERVENTION_CODES. */
  interventions: Array<{ queryId: string; code: string }>;
}

const SAFE_REASON = 'The evidence is not strong enough to exclude this search automatically.';
const SAFE_QUESTION = 'Does this search match what the business actually offers?';

const SAFE_SYNTAX = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} '&.\-]*$/u;

function clean(text: string): string {
  return text.normalize('NFC').trim().replace(/\s+/g, ' ');
}

function rows(input: IntentInput): QueryRow[] {
  return input.queries.map((q) => ({
    id: q.id,
    text: q.text,
    adGroupId: q.adGroupId,
    campaignId: input.business.id,
    costCents: q.costCents,
    qualifiedLeads: q.qualifiedLeads,
  }));
}

/** The one negative the system would apply to exclude a query: exact, ad-group scoped. */
export function exclusionFor(input: IntentInput, queryId: string): Negative {
  const q = input.queries.find((x) => x.id === queryId);
  if (!q) throw new Error(`unknown query ${queryId}`);
  return { text: clean(q.text), matchType: 'exact', scope: 'adGroup', scopeId: q.adGroupId };
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/** Deterministic sha256 of everything an exclusion decision depends on. */
export function auditFingerprint(input: IntentInput, existing: Negative[]): string {
  const neg = (existing ?? []).map(canonical).sort();
  return createHash('sha256').update(canonical({ input, existing: neg })).digest('hex');
}

function failAll(input: unknown, reason: string): GuardResult {
  const queries = (input as { queries?: unknown })?.queries;
  const ids = Array.isArray(queries)
    ? queries.map((q) => (q as { id?: unknown })?.id).filter((x): x is string => typeof x === 'string')
    : [];
  return { findings: [], blocked: ids.map((queryId) => ({ queryId, reason })), interventions: [] };
}

function existingOk(existing: unknown): existing is Negative[] {
  return (
    Array.isArray(existing) &&
    existing.every((n) => !!n && typeof n === 'object' && isValidNegative(n) && n.scopeId.trim().length > 0)
  );
}

function downgrade(f: Finding): Finding {
  return {
    queryId: f.queryId,
    decision: 'investigate',
    reason: SAFE_REASON,
    factIds: f.factIds,
    question: SAFE_QUESTION,
  };
}

export function guardFindings(input: IntentInput, raw: Finding[], existing: Negative[] = []): GuardResult {
  const parsedInput = IntentInputSchema.safeParse(input);
  if (!parsedInput.success) return failAll(input, 'Invalid input; nothing can be excluded.');
  const idCount =
    input.business.facts.length + input.queries.length + input.ads.length + input.pages.length;
  if (citableIds(input).size !== idCount) return failAll(input, 'Ids collide across facts, queries, ads or pages.');
  if (!existingOk(existing)) return failAll(input, 'Existing negative keywords could not be read.');
  if (!Array.isArray(raw)) return failAll(input, 'Model output was not a list of findings.');

  const parsed: Finding[] = [];
  for (const f of raw) {
    const r = FindingSchema.safeParse(f);
    if (!r.success) return failAll(input, 'Model output was malformed.');
    parsed.push(r.data);
  }
  if (checkFindings(input, parsed).length > 0) {
    return failAll(input, 'Model output did not cover every query with valid citations.');
  }

  const factIds = new Set(input.business.facts.map((f) => f.id));
  const queryRows = rows(input);
  const blocked: GuardResult['blocked'] = [];
  const interventions: GuardResult['interventions'] = [];
  const out: Finding[] = [];

  for (const f of parsed) {
    const q = input.queries.find((x) => x.id === f.queryId)!;
    const block = (code: string, why: string): void => {
      blocked.push({ queryId: f.queryId, reason: why });
      interventions.push({ queryId: f.queryId, code });
      out.push(downgrade(f));
    };
    const downgradeQuiet = (code: string): void => {
      if (f.decision !== 'investigate') interventions.push({ queryId: f.queryId, code });
      out.push(downgrade(f));
    };

    if (f.decision === 'exclude') {
      if (!f.factIds.includes(q.id) || !f.factIds.some((c) => factIds.has(c))) {
        block('missing_citation', 'Exclusion needs citations to the search and to a business fact.');
        continue;
      }
      if (q.qualifiedLeads > 0) {
        block('protected_leads', 'This search has produced qualified leads, so it is protected.');
        continue;
      }
      const text = clean(q.text);
      if (!SAFE_SYNTAX.test(text) || text.split(' ').some((t) => t.startsWith('-')) || text.split(' ').length > 16) {
        block('invalid_syntax', 'Search text has ambiguous negative keyword syntax.');
        continue;
      }
      const neg = exclusionFor(input, q.id);
      if (!isValidNegative(neg)) {
        block('invalid_syntax', 'The negative keyword is invalid.');
        continue;
      }
      const sim = simulateNegatives(queryRows, [neg], existing);
      if (sim.alreadyBlockedIds.includes(q.id)) {
        block('already_blocked', 'This search is already blocked by an existing negative keyword.');
        continue;
      }
      if (!sim.affectedIds.includes(q.id)) {
        block('invalid_syntax', 'The negative keyword would not block this search.');
        continue;
      }
      if (sim.affectedIds.length > 1 || sim.affectedIds[0] !== q.id) {
        block('collateral', 'The negative keyword would also block other searches.');
        continue;
      }
      const unsupported = exclusionIssue(input, f);
      if (unsupported) {
        block('unsupported_exclusion', `The cited business facts do not support this exclusion: ${unsupported}.`);
        continue;
      }
      if (claimIssue(input, f)) {
        block('unsupported_claim', 'Exclusion explanation contained unverifiable numbers or savings claims.');
        continue;
      }
      out.push({ ...f });
      continue;
    }

    if (f.decision === 'mismatch') {
      const ad = input.ads.find((a) => a.id === q.adId);
      if (!ad || !f.factIds.includes(ad.id) || !f.factIds.includes(ad.pageId)) {
        downgradeQuiet('missing_destination_evidence');
        continue;
      }
    }

    if (claimIssue(input, f)) {
      downgradeQuiet('unsupported_claim');
      continue;
    }
    out.push({ ...f });
  }
  return { findings: out, blocked, interventions };
}
