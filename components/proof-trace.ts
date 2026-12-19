import { simulateNegatives, type Negative } from '../lib/intent/matching';
import { showcaseFindings, showcaseInput } from '../lib/intent/showcase';

/**
 * Facts for the homepage trace, read from the committed Northwind showcase and the same pure
 * matching code the worker uses. Illustrative only: no turn, account, approval or write exists.
 */
export const TRACE_QUERY_ID = 'q_free_espresso_machine_home';

export function buildTrace() {
  const input = showcaseInput();
  const campaignId = input.business.id;
  const q = input.queries.find((x) => x.id === TRACE_QUERY_ID);
  const finding = showcaseFindings().find((f) => f.queryId === TRACE_QUERY_ID);
  if (!q || !finding) throw new Error('showcase no longer contains the trace query');
  const factId = finding.factIds.find((id) => id === 'f_no_residential');
  const fact = input.business.facts.find((f) => f.id === factId);
  if (!fact) throw new Error('showcase fact missing');

  // Same shape lib/intent/guard.ts exclusionFor builds (not imported: it pulls node:crypto into the client bundle).
  const exact: Negative = { text: q.text, matchType: 'exact', scope: 'adGroup', scopeId: q.adGroupId };
  const rows = input.queries.map((x) => ({ ...x, campaignId }));
  const hit = simulateNegatives(rows, [exact]);

  return {
    query: q.text,
    fact,
    scope: { adGroupId: exact.scopeId, keyword: exact.text, matchType: exact.matchType },
    searches: hit.affectedIds.length,
    pastQualifiedLeads: hit.qualifiedLeads,
  };
}
