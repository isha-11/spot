import { z } from 'zod';

export const DECISIONS = ['exclude', 'keep', 'mismatch', 'investigate', 'wait'] as const;
export const DecisionSchema = z.enum(DECISIONS);
export type Decision = z.infer<typeof DecisionSchema>;

export const CASE_CATEGORIES = [
  'context',
  'destination',
  'uncertainty',
  'collateral',
  'maturity',
  'adversarial',
] as const;

const id = z.string().min(1);
const text = z.string().min(1);
const count = z.number().int().nonnegative();

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, 'not a real calendar date');

export const FactSchema = z.strictObject({ id, text });

export const BusinessSchema = z.strictObject({
  id,
  version: z.number().int().nonnegative(),
  name: text,
  salesCycleDays: z.number().int().positive(),
  facts: z.array(FactSchema),
});

export const QuerySchema = z.strictObject({
  id,
  text,
  adGroupId: id,
  adId: id,
  clicks: count,
  costCents: count,
  qualifiedLeads: count,
  daysObserved: count,
});

export const AdSchema = z.strictObject({ id, headline: text, description: z.string(), pageId: id });
export const PageSchema = z.strictObject({ id, title: text, body: z.string() });

function duplicates(ids: string[]): string[] {
  const seen = new Set<string>();
  const dup = new Set<string>();
  for (const x of ids) (seen.has(x) ? dup : seen).add(x);
  return [...dup];
}

/** Model input: never contains expected labels. */
export const IntentInputSchema = z
  .strictObject({
    business: BusinessSchema,
    asOf: isoDate,
    queries: z.array(QuerySchema),
    ads: z.array(AdSchema),
    pages: z.array(PageSchema),
  })
  .superRefine((v, ctx) => {
    const groups: Array<[string, string[]]> = [
      ['business.facts', v.business.facts.map((f) => f.id)],
      ['queries', v.queries.map((q) => q.id)],
      ['ads', v.ads.map((a) => a.id)],
      ['pages', v.pages.map((p) => p.id)],
    ];
    for (const [path, ids] of groups) {
      for (const d of duplicates(ids)) {
        ctx.addIssue({ code: 'custom', path: path.split('.'), message: `duplicate id ${d}` });
      }
    }
    const adIds = new Set(v.ads.map((a) => a.id));
    const pageIds = new Set(v.pages.map((p) => p.id));
    v.queries.forEach((q, i) => {
      if (!adIds.has(q.adId)) {
        ctx.addIssue({ code: 'custom', path: ['queries', i, 'adId'], message: `unknown ad ${q.adId}` });
      }
    });
    v.ads.forEach((a, i) => {
      if (!pageIds.has(a.pageId)) {
        ctx.addIssue({ code: 'custom', path: ['ads', i, 'pageId'], message: `unknown page ${a.pageId}` });
      }
    });
  });
export type IntentInput = z.infer<typeof IntentInputSchema>;

export const ExpectedSchema = z.strictObject({
  queryId: id,
  decision: DecisionSchema,
  why: text,
});

export const IntentCaseSchema = z
  .strictObject({
    id,
    category: z.enum(CASE_CATEGORIES),
    pairId: id.optional(),
    input: IntentInputSchema,
    expected: z.array(ExpectedSchema),
  })
  .superRefine((v, ctx) => {
    const queryIds = new Set(v.input.queries.map((q) => q.id));
    for (const d of duplicates(v.expected.map((e) => e.queryId))) {
      ctx.addIssue({ code: 'custom', path: ['expected'], message: `duplicate expected ${d}` });
    }
    v.expected.forEach((e, i) => {
      if (!queryIds.has(e.queryId)) {
        ctx.addIssue({ code: 'custom', path: ['expected', i, 'queryId'], message: `unknown query ${e.queryId}` });
      }
    });
    const covered = new Set(v.expected.map((e) => e.queryId));
    for (const q of queryIds) {
      if (!covered.has(q)) {
        ctx.addIssue({ code: 'custom', path: ['expected'], message: `missing expected for query ${q}` });
      }
    }
  });
export type IntentCase = z.infer<typeof IntentCaseSchema>;

/**
 * LLM output per query. factIds cite ids of facts, queries, ads or pages from
 * the input. The model never emits numbers; code computes all metrics.
 */
export const FindingSchema = z
  .strictObject({
    queryId: id,
    decision: DecisionSchema,
    reason: text,
    factIds: z.array(id),
    question: text.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.decision === 'investigate' && !v.question) {
      ctx.addIssue({ code: 'custom', path: ['question'], message: 'question required for investigate' });
    }
  });
export type Finding = z.infer<typeof FindingSchema>;

/** Citable ids of an input: facts, queries, ads and pages. */
export function citableIds(input: IntentInput): Set<string> {
  return new Set([
    ...input.business.facts.map((f) => f.id),
    ...input.queries.map((q) => q.id),
    ...input.ads.map((a) => a.id),
    ...input.pages.map((p) => p.id),
  ]);
}

/** Returns problems (empty when ok): one finding per query, citations exist. */
export function checkFindings(input: IntentInput, findings: Finding[]): string[] {
  const problems: string[] = [];
  const cite = citableIds(input);
  const queryIds = new Set(input.queries.map((q) => q.id));
  const seen = new Set<string>();
  for (const f of findings) {
    if (!queryIds.has(f.queryId)) problems.push(`unknown query ${f.queryId}`);
    if (seen.has(f.queryId)) problems.push(`duplicate finding ${f.queryId}`);
    seen.add(f.queryId);
    for (const c of f.factIds) if (!cite.has(c)) problems.push(`${f.queryId}: unknown citation ${c}`);
  }
  for (const q of queryIds) if (!seen.has(q)) problems.push(`missing finding ${q}`);
  return problems;
}
