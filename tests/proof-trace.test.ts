import { describe, expect, it } from 'vitest';
import { buildTrace } from '../components/proof-trace';

describe('homepage trace facts', () => {
  const t = buildTrace();
  it('cites the real fact that rules the search out', () => {
    expect(t.query).toBe('free espresso machine for home');
    expect(t.fact).toMatchObject({ id: 'f_no_residential' });
    expect(t.fact.text).toMatch(/does not sell residential or home/i);
  });
  it('scopes one exact ad-group negative that matches one search with no past qualified leads', () => {
    expect(t.scope).toEqual({ adGroupId: 'ag_commercial_machines', keyword: 'free espresso machine for home', matchType: 'exact' });
    expect(t.searches).toBe(1);
    expect(t.pastQualifiedLeads).toBe(0);
  });
});
