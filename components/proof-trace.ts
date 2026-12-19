import { simulateNegatives, type Negative } from '../lib/intent/matching';
import { showcaseFindings, showcaseInput } from '../lib/intent/showcase';

/**
 * Illustrative synthetic record for the homepage trace. Built from the committed Northwind showcase
 * and the same pure matching/guard code the worker uses, so the numbers cannot drift from the code.
 * It is not telemetry: no turn id, timestamp, account id or approval exists for it.
 */
export const TRACE_QUERY_ID = 'q_free_espresso_machine_home';
const BROAD_QUERY_ID = 'q_commercial_machine_free_installation';

export type Trace = {
  query: string;
  adGroupId: string;
  clicks: number;
  qualifiedLeads: number;
  fact: { id: string; text: string };
  citedIds: string[];
  broad: { rule: string; blocked: number; lostLeads: number; example: string };
  exact: { rule: string; blocked: number; lostLeads: number };
  target: { adGroupId: string; keyword: string; matchType: string };
  requested: { adGroupId: string; keyword: string; matchType: string };
  confirmed: { adGroupId: string; keyword: string; matchType: string };
  verified: boolean;
};

export function buildTrace(): Trace {
  const input = showcaseInput();
  const campaignId = input.business.id;
  const rows = input.queries.map((q) => ({
    id: q.id,
    text: q.text,
    adGroupId: q.adGroupId,
    campaignId,
    costCents: q.costCents,
    qualifiedLeads: q.qualifiedLeads,
  }));
  const q = input.queries.find((x) => x.id === TRACE_QUERY_ID);
  const finding = showcaseFindings().find((f) => f.queryId === TRACE_QUERY_ID);
  const example = input.queries.find((x) => x.id === BROAD_QUERY_ID);
  if (!q || !finding || !example) throw new Error('showcase no longer contains the trace query');

  const factId = finding.factIds.find((id) => id.startsWith('f_') && id !== 'f_product') ?? finding.factIds[1]!;
  const fact = input.business.facts.find((f) => f.id === factId);
  if (!fact) throw new Error('showcase fact missing');

  const broadRule: Negative = { text: 'free', matchType: 'phrase', scope: 'campaign', scopeId: campaignId };
  // Same shape lib/intent/guard.ts exclusionFor builds (not imported: it pulls node:crypto into the client bundle).
  const exactRule: Negative = { text: q.text, matchType: 'exact', scope: 'adGroup', scopeId: q.adGroupId };
  const broad = simulateNegatives(rows, [broadRule]);
  const exact = simulateNegatives(rows, [exactRule]);

  const target = { adGroupId: exactRule.scopeId, keyword: exactRule.text, matchType: exactRule.matchType };
  const confirmed = { adGroupId: target.adGroupId, keyword: target.keyword, matchType: target.matchType };

  return {
    query: q.text,
    adGroupId: q.adGroupId,
    clicks: q.clicks,
    qualifiedLeads: q.qualifiedLeads,
    fact: { id: fact.id, text: fact.text },
    citedIds: finding.factIds,
    broad: { rule: 'free', blocked: broad.affectedIds.length, lostLeads: broad.qualifiedLeads, example: example.text },
    exact: { rule: exactRule.text, blocked: exact.affectedIds.length, lostLeads: exact.qualifiedLeads },
    target,
    requested: target,
    confirmed,
    verified: JSON.stringify(target) === JSON.stringify(confirmed),
  };
}
