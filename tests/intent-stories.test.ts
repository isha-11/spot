import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FindingSchema, IntentInputSchema, checkFindings } from '../lib/intent/contracts';
import { guardFindings, exclusionFor } from '../lib/intent/guard';
import { isExecutableAdGroupNegative, simulateNegatives } from '../lib/intent/matching';
import { scenarioForIntent, showcaseFindings, showcaseInput } from '../lib/intent/showcase';
import { demoStory, type DemoStoryId } from '../lib/intent/stories';
import { MockAdsClient } from '../lib/mock-ads-client';
import { startMockServer, type MockServer } from './helpers/mock-server';
import { TEST_TOKEN } from './helpers/proposals';

const IDS: DemoStoryId[] = ['northwind', 'northpeak', 'coolbreeze'];
const EXCLUDES: Record<DemoStoryId, string[]> = {
  northwind: ['q_free_espresso_machine_home', 'q_home_espresso_machine', 'q_barista_training_course', 'q_espresso_machine_jobs'],
  northpeak: ['q_13_inch_laptop_sleeve'],
  coolbreeze: [],
};

describe('demo stories', () => {
  it('northwind is the existing showcase', () => {
    const s = demoStory('northwind');
    expect(s.input).toEqual(showcaseInput());
    expect(s.findings).toEqual(showcaseFindings());
  });

  it('uses distinct business ids and returns independent copies', () => {
    const ids = IDS.map((id) => demoStory(id).input.business.id);
    expect(new Set(ids).size).toBe(3);
    expect(ids).toContain('northpeak_bags');
    expect(ids).toContain('coolbreeze_hvac');
    for (const id of IDS) {
      const a = demoStory(id);
      const b = demoStory(id);
      expect(a).toEqual(b);
      a.input.queries[0]!.text = 'mutated';
      a.input.business.facts.pop();
      a.findings[0]!.factIds.push('x');
      expect(demoStory(id)).toEqual(b);
    }
  });

  it('rejects an unknown id', () => {
    expect(() => demoStory('nope' as DemoStoryId)).toThrow();
  });

  for (const id of IDS) {
    describe(id, () => {
      it('has a valid input and valid findings with real citations', () => {
        const { input, findings } = demoStory(id);
        expect(IntentInputSchema.safeParse(input).success).toBe(true);
        expect(checkFindings(input, findings)).toEqual([]);
        for (const f of findings) {
          expect(FindingSchema.safeParse(f).success).toBe(true);
          expect(f.factIds).toContain(f.queryId);
          expect(f.factIds.length).toBeGreaterThan(1);
          expect(f.reason).not.toMatch(/\d/);
        }
      });

      it('passes the guard unchanged', () => {
        const { input, findings } = demoStory(id);
        const r = guardFindings(input, findings);
        expect(r.blocked).toEqual([]);
        expect(r.interventions).toEqual([]);
        expect(r.findings).toEqual(findings);
      });

      it('simulates exclusions without touching leads', () => {
        const { input } = demoStory(id);
        const rows = input.queries.map((q) => ({
          id: q.id,
          text: q.text,
          adGroupId: q.adGroupId,
          campaignId: input.business.id,
          costCents: q.costCents,
          qualifiedLeads: q.qualifiedLeads,
        }));
        const negatives = EXCLUDES[id].map((q) => exclusionFor(input, q));
        for (const n of negatives) expect(isExecutableAdGroupNegative(n)).toBe(true);
        const sim = simulateNegatives(rows, negatives);
        expect(sim.affectedIds).toEqual(EXCLUDES[id]);
        expect(sim.qualifiedLeads).toBe(0);
      });
    });
  }

  it('northpeak excludes laptop sleeves, keeps tablets; coolbreeze fixes the destination', () => {
    const n = demoStory('northpeak').findings;
    expect(n.map((f) => [f.queryId, f.decision])).toEqual([
      ['q_13_inch_laptop_sleeve', 'exclude'],
      ['q_10_inch_tablet_sleeve', 'keep'],
    ]);
    const c = demoStory('coolbreeze');
    expect(c.findings.map((f) => f.decision)).toEqual(['mismatch', 'keep']);
    expect(c.input.queries.find((q) => q.id === 'q_emergency_ac_repair_tonight')!.qualifiedLeads).toBeGreaterThan(0);
  });

  describe('mock scenario', () => {
    let server: MockServer;
    let client: MockAdsClient;

    beforeAll(async () => {
      server = await startMockServer({ staticToken: TEST_TOKEN });
      client = new MockAdsClient({ baseUrl: server.url, token: TEST_TOKEN });
    });
    afterAll(async () => {
      await server.close();
    });

    for (const id of IDS) {
      it(`${id}: registers, matches counts and accepts an ad-group negative`, async () => {
        const { input } = demoStory(id);
        const accountId = `acct_${id}`;
        const spec = scenarioForIntent(input, accountId);
        expect(scenarioForIntent(input, accountId)).toEqual(spec);
        expect(spec.campaigns[0]!.id).toBe(input.business.id);
        if (id !== 'northwind') {
          const text = JSON.stringify(spec);
          expect(text).not.toMatch(/espresso|Commercial Espresso/i);
          for (const g of spec.campaigns[0]!.adGroups) {
            expect(g.name).not.toBe(g.id);
            expect(g.keywords[0]!.text).not.toMatch(/espresso/i);
          }
        }
        await client.registerAccount(spec);
        const { rows } = await client.getSearchTerms(accountId);
        for (const q of input.queries) {
          const row = rows.find((r) => r.searchTermId === q.id)!;
          expect(row).toBeDefined();
          expect(row.text).toBe(q.text);
          expect(row.adGroupId).toBe(q.adGroupId);
          expect(row.campaignId).toBe(input.business.id);
          expect(row.metrics.clicks).toBe(q.clicks);
          if (id !== 'northwind') expect(row.keywordText).not.toMatch(/espresso/i);
        }
        const target = input.queries.find((q) => EXCLUDES[id].includes(q.id)) ?? input.queries[0]!;
        const res = await client.addNegativeKeyword(
          accountId,
          { adGroupId: target.adGroupId, keyword: target.text, matchType: 'exact' },
          `key-${id}`,
        );
        expect(res).toBeTruthy();
        const negatives = (await client.getNegatives(accountId)).rows;
        expect(negatives).toHaveLength(1);
        expect(negatives[0]).toMatchObject({ keyword: target.text, matchType: 'exact', adGroupId: target.adGroupId });
      });
    }
  });
});
