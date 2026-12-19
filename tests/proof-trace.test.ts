import { describe, expect, it } from 'vitest';
import { buildTrace, TRACE_QUERY_ID } from '../components/proof-trace';

describe('homepage trace record', () => {
  const t = buildTrace();
  it('uses the showcase query and its cited exclusion fact', () => {
    expect(TRACE_QUERY_ID).toBe('q_free_espresso_machine_home');
    expect(t.query).toBe('free espresso machine for home');
    expect(t.qualifiedLeads).toBe(0);
    expect(t.fact.id).toBe('f_no_residential');
    expect(t.citedIds).toContain(t.fact.id);
  });
  it('shows the broad block costing leads and the exact block costing none', () => {
    expect(t.broad.lostLeads).toBeGreaterThan(0);
    expect(t.broad.blocked).toBeGreaterThan(1);
    expect(t.exact).toMatchObject({ blocked: 1, lostLeads: 0 });
  });
  it('requests an exact ad-group negative and read-back matches it', () => {
    expect(t.target).toEqual({ adGroupId: 'ag_commercial_machines', keyword: t.query, matchType: 'exact' });
    expect(t.verified).toBe(true);
  });
});
