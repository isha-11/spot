import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MockAdsClient, MockAdsError, type FaultConfig } from '../lib/mock-ads-client';
import { buildScenario, showcaseScenario } from '../lib/scenarios';
import type { AccountSummary, ScenarioSpec } from '../lib/types';
import { startMockServer, type MockServer } from './helpers/mock-server';

const TOKEN = 'test-token';

type RawOptions = Omit<RequestInit, 'headers'> & {
  token?: string | null;
  headers?: Record<string, string>;
};

function sumKeywordMetrics(spec: ScenarioSpec, from: string, to: string) {
  const totals = {
    impressions: 0,
    clicks: 0,
    cost: 0,
    conversions: 0,
    conversionValue: 0,
    days: 0,
  };
  const dates = new Set<string>();
  for (const campaign of spec.campaigns) {
    for (const adGroup of campaign.adGroups) {
      for (const keyword of adGroup.keywords) {
        for (const metric of keyword.metrics) {
          if (metric.date < from || metric.date > to) continue;
          totals.impressions += metric.impressions;
          totals.clicks += metric.clicks;
          totals.cost += metric.cost;
          totals.conversions += metric.conversions;
          totals.conversionValue += metric.conversionValue;
          dates.add(metric.date);
        }
      }
    }
  }
  return { ...totals, cost: Math.round(totals.cost * 100) / 100, conversionValue: Math.round(totals.conversionValue * 100) / 100, days: dates.size };
}

function smallSpec(id: string, overrides: Partial<ScenarioSpec> = {}): ScenarioSpec {
  const spec = buildScenario({
    id,
    name: 'Custom Roasters',
    seed: 777,
    asOf: '2026-12-10',
    targetCac: 60,
    days: 30,
    campaigns: [
      {
        id: 'c1',
        name: 'Core',
        dailyBudget: 20,
        adGroups: [
          {
            id: 'g1',
            name: 'Main',
            keywords: [
              {
                id: 'k1',
                text: 'custom coffee',
                matchType: 'exact',
                clicksPerDay: 2,
                cpc: 1.2,
                cvr: 0.1,
                valuePerConversion: 80,
              },
            ],
            searchTerms: [
              {
                id: 's1',
                text: 'custom coffee near me',
                keywordId: 'k1',
                clicksPerDay: 0.5,
                cpc: 1.1,
                cvr: 0,
              },
            ],
          },
        ],
      },
    ],
  });
  return { ...spec, ...overrides };
}

describe('mock ads api', () => {
  let server: MockServer;
  let client: MockAdsClient;

  async function raw(path: string, options: RawOptions = {}) {
    const { token, headers: extraHeaders, ...init } = options;
    const headers: Record<string, string> = { ...(extraHeaders ?? {}) };
    const bearer = token === undefined ? TOKEN : token;
    if (bearer) headers.authorization = `Bearer ${bearer}`;
    if (init.body !== undefined && !headers['content-type']) {
      headers['content-type'] = 'application/json';
    }
    return fetch(`${server.url}${path}`, { ...init, headers });
  }

  async function readJson<T = Record<string, unknown>>(response: Response): Promise<T> {
    return (await response.json()) as T;
  }

  beforeAll(async () => {
    server = await startMockServer({ staticToken: TOKEN });
    client = new MockAdsClient({ baseUrl: server.url, token: TOKEN });
  });

  afterAll(async () => {
    await server.close();
  });

  beforeEach(async () => {
    client.setToken(TOKEN);
    await client.reset();
  });

  describe('health and auth', () => {
    it('serves /health without auth', async () => {
      const response = await raw('/health', { token: null });
      expect(response.status).toBe(200);
      expect(await readJson(response)).toEqual({ ok: true });
    });

    it('rejects missing and invalid tokens on /v1 routes', async () => {
      const missing = await raw('/v1/accounts/showcase', { token: null });
      expect(missing.status).toBe(401);
      expect(await readJson(missing)).toEqual({
        error: { code: 'unauthorized', message: 'missing or invalid token' },
      });

      const invalid = await raw('/v1/accounts/showcase', { token: 'nope' });
      expect(invalid.status).toBe(401);
      const body = await readJson<{ error: { code: string } }>(invalid);
      expect(body.error.code).toBe('unauthorized');

      const register = await raw('/v1/_accounts', {
        method: 'POST',
        token: null,
        body: JSON.stringify({ spec: smallSpec('noauth') }),
      });
      expect(register.status).toBe(401);
    });

    it('issues 5-minute tokens accepted on protected routes', async () => {
      const response = await raw('/v1/auth/token', { method: 'POST', token: null });
      expect(response.status).toBe(200);
      const body = await readJson<{ token: string; expiresAt: string }>(response);
      expect(body.token).toMatch(/^mkt_/);
      const ttl = new Date(body.expiresAt).getTime() - Date.now();
      expect(ttl).toBeGreaterThan(4 * 60 * 1000);
      expect(ttl).toBeLessThanOrEqual(5 * 60 * 1000 + 1000);

      const withIssued = await raw('/v1/accounts/showcase', { token: body.token });
      expect(withIssued.status).toBe(200);
    });

    it('refreshes an invalid client token once on 401', async () => {
      client.setToken('not-a-real-token');
      const meta = await client.getAccount('showcase');
      expect(meta.accountId).toBe('showcase');
      expect(client.getToken()).not.toBe('not-a-real-token');
    });
  });

  describe('reads', () => {
    it('returns account metadata', async () => {
      const meta = await client.getAccount('showcase');
      expect(meta).toEqual({
        accountId: 'showcase',
        name: 'Northwind Coffee',
        currency: 'USD',
        targetCac: 45,
        asOf: '2026-12-16',
        brandTerms: ['northwind coffee', 'northwind coffee near me'],
      });
    });

    it('returns 404 for unknown accounts', async () => {
      const response = await raw('/v1/accounts/missing/summary');
      expect(response.status).toBe(404);
      const body = await readJson<{ error: { code: string; message: string } }>(response);
      expect(body.error.code).toBe('not_found');
    });

    it('aggregates summary totals from filtered daily metrics', async () => {
      const spec = showcaseScenario();
      const from = '2026-11-17';
      const to = '2026-12-16';
      const summary: AccountSummary = await client.getSummary('showcase', { from, to });
      const expected = sumKeywordMetrics(spec, from, to);

      expect(summary.accountId).toBe('showcase');
      expect(summary.name).toBe('Northwind Coffee');
      expect(summary.currency).toBe('USD');
      expect(summary.targetCac).toBe(45);
      expect(summary.window).toEqual({ from, to });
      expect(summary.totals.impressions).toBe(expected.impressions);
      expect(summary.totals.clicks).toBe(expected.clicks);
      expect(summary.totals.cost).toBeCloseTo(expected.cost, 2);
      expect(summary.totals.conversions).toBe(expected.conversions);
      expect(summary.totals.conversionValue).toBeCloseTo(expected.conversionValue, 2);
      expect(summary.totals.days).toBe(30);
      expect(summary.totals.leadQuality).toBeNull();
      expect(summary.totals.ctr).toBeCloseTo(expected.clicks / expected.impressions, 5);
      expect(summary.totals.cpa).toBeCloseTo(expected.cost / expected.conversions, 4);
      expect(summary.totals.roas).toBeCloseTo(expected.conversionValue / expected.cost, 4);
      expect(summary.campaigns).toHaveLength(3);
      expect(summary.campaigns.map((c) => c.campaignId)).toEqual([
        'camp_search_beans',
        'camp_search_brand',
        'camp_search_deals',
      ]);
      const adGroups = summary.campaigns.flatMap((c) => c.adGroups);
      expect(adGroups).toHaveLength(4);
      expect(adGroups.reduce((total, group) => total + group.totals.clicks, 0)).toBe(
        summary.totals.clicks,
      );
    });

    it('computes days and totals for a narrowed window', async () => {
      const spec = showcaseScenario();
      const summary = await client.getSummary('showcase', { from: '2026-12-14', to: '2026-12-16' });
      const expected = sumKeywordMetrics(spec, '2026-12-14', '2026-12-16');
      expect(summary.window).toEqual({ from: '2026-12-14', to: '2026-12-16' });
      expect(summary.totals.clicks).toBe(expected.clicks);
      expect(summary.totals.days).toBe(expected.days);
      expect(summary.totals.conversions).toBe(expected.conversions);

      const oneDay = await client.getSummary('showcase', { from: '2026-12-16', to: '2026-12-16' });
      expect(oneDay.totals.days).toBe(1);
      expect(oneDay.totals.clicks).toBeGreaterThan(0);
    });

    it('lists search terms with keyword and ad group context', async () => {
      const { rows } = await client.getSearchTerms('showcase');
      expect(rows).toHaveLength(12);
      const vouchers = rows.find((row) => row.text === 'free coffee vouchers')!;
      expect(vouchers).toMatchObject({
        searchTermId: 'st_free_coffee_vouchers',
        keywordId: 'kw_coffee_subscription_deals',
        keywordText: 'coffee subscription deals',
        adGroupId: 'ag_coffee_deals',
        adGroupName: 'Coffee Deals',
        campaignId: 'camp_search_deals',
        campaignName: 'Search - Deals',
      });
      expect(vouchers.metrics.conversions).toBe(0);
      expect(vouchers.metrics.conversionValue).toBe(0);
      expect(vouchers.metrics.clicks).toBeGreaterThanOrEqual(38);
      expect(vouchers.metrics.days).toBe(30);
      expect(vouchers.metrics.cpa).toBeNull();
      expect(vouchers.metrics.roas).toBe(0);

      const lowQuality = rows.find((row) => row.text === 'cheap coffee samples')!;
      expect(lowQuality.metrics.leadQuality).toBe(0.18);
      expect(lowQuality.metrics.leadQuality).toBeGreaterThanOrEqual(0);
      expect(lowQuality.metrics.leadQuality).toBeLessThanOrEqual(1);

      const steady = rows.find((row) => row.text === 'free coffee vouchers')!;
      expect(steady.metrics.leadQuality).toBeNull();
    });

    it('filters search terms by minClicks and minCost over the date range', async () => {
      const all = await client.getSearchTerms('showcase', { from: '2026-11-17', to: '2026-12-16' });
      const filtered = await client.getSearchTerms('showcase', {
        from: '2026-11-17',
        to: '2026-12-16',
        minClicks: 30,
        minCost: 40,
      });
      expect(filtered.rows.length).toBeLessThan(all.rows.length);
      for (const row of filtered.rows) {
        expect(row.metrics.clicks).toBeGreaterThanOrEqual(30);
        expect(row.metrics.cost).toBeGreaterThanOrEqual(40);
      }
      const texts = filtered.rows.map((row) => row.text);
      expect(texts).toContain('free coffee vouchers');
      expect(texts).not.toContain('single origin coffee');

      const none = await client.getSearchTerms('showcase', { minClicks: 100000 });
      expect(none.rows).toEqual([]);
    });

    it('lists keywords with status and totals', async () => {
      const { rows } = await client.getKeywords('showcase');
      expect(rows).toHaveLength(8);
      expect(rows.every((row) => row.status === 'enabled')).toBe(true);
      const wholesale = rows.find((row) => row.keywordId === 'kw_wholesale_coffee_beans')!;
      expect(wholesale).toMatchObject({
        text: 'wholesale coffee beans',
        matchType: 'phrase',
        adGroupId: 'ag_coffee_beans',
        campaignId: 'camp_search_beans',
      });
      expect(wholesale.metrics.conversions).toBe(0);
      expect(wholesale.metrics.cost).toBeGreaterThanOrEqual(180);
      expect(wholesale.metrics.days).toBe(30);
      const highValue = rows.find((row) => row.keywordId === 'kw_single_origin_subscription')!;
      expect(highValue.metrics.conversionValue).toBeGreaterThan(highValue.metrics.cost * 3);
    });

    it('lists existing negatives', async () => {
      const { rows } = await client.getNegatives('showcase');
      expect(rows).toEqual([
        {
          id: 'neg_decaf',
          keyword: 'decaf',
          matchType: 'broad',
          adGroupId: null,
          createdAt: '2026-11-16T00:00:00.000Z',
        },
      ]);
    });

    it('rejects invalid query parameters with JSON errors', async () => {
      const badDate = await raw('/v1/accounts/showcase/summary?from=yesterday');
      expect(badDate.status).toBe(400);
      expect((await readJson<{ error: { code: string } }>(badDate)).error.code).toBe('bad_request');

      const badNumber = await raw('/v1/accounts/showcase/search-terms?minClicks=abc');
      expect(badNumber.status).toBe(400);
    });
  });

  describe('writes and idempotency', () => {
    it('adds a negative keyword once per Idempotency-Key', async () => {
      const input = {
        adGroupId: 'ag_coffee_deals',
        keyword: 'free coffee vouchers',
        matchType: 'phrase' as const,
      };

      const missingKey = await raw('/v1/accounts/showcase/negative-keywords', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      expect(missingKey.status).toBe(400);
      expect((await readJson<{ error: { code: string } }>(missingKey)).error.code).toBe('bad_request');

      const first = await client.addNegativeKeyword('showcase', input, 'neg-key-1');
      expect(first.status).toBe('applied');
      expect(first.changeId).toBeTruthy();
      expect(first.requested).toEqual({
        accountId: 'showcase',
        adGroupId: 'ag_coffee_deals',
        keyword: 'free coffee vouchers',
        matchType: 'phrase',
      });
      expect(first.confirmed).toMatchObject({
        keyword: 'free coffee vouchers',
        matchType: 'phrase',
        adGroupId: 'ag_coffee_deals',
      });

      const second = await client.addNegativeKeyword('showcase', input, 'neg-key-1');
      expect(second).toEqual(first);

      const negatives = await client.getNegatives('showcase');
      expect(negatives.rows).toHaveLength(2);
      expect(negatives.rows.filter((row) => row.keyword === 'free coffee vouchers')).toHaveLength(1);

      await expect(
        client.addNegativeKeyword('showcase', input, 'neg-key-2'),
      ).rejects.toMatchObject({ status: 409, code: 'conflict' });
      const after = await client.getNegatives('showcase');
      expect(after.rows).toHaveLength(2);
    });

    it('rejects adding an existing negative (decaf duplicate)', async () => {
      await expect(
        client.addNegativeKeyword('showcase', { keyword: 'decaf', matchType: 'broad' }, 'dup-decaf'),
      ).rejects.toMatchObject({ status: 409, code: 'conflict' });
      const existing = await client.getNegatives('showcase');
      expect(existing.rows).toHaveLength(1);
    });

    it('rejects an unknown adGroupId', async () => {
      await expect(
        client.addNegativeKeyword(
          'showcase',
          { adGroupId: 'ag_missing', keyword: 'x', matchType: 'exact' },
          'bad-group',
        ),
      ).rejects.toMatchObject({ status: 404, code: 'not_found' });
    });

    it('pauses a keyword once per Idempotency-Key and reflects it on reads', async () => {
      const missingKey = await raw('/v1/accounts/showcase/keywords/kw_wholesale_coffee_beans/pause', {
        method: 'POST',
      });
      expect(missingKey.status).toBe(400);

      const first = await client.pauseKeyword('showcase', 'kw_wholesale_coffee_beans', 'pause-key-1');
      expect(first.status).toBe('applied');
      expect(first.requested).toEqual({
        accountId: 'showcase',
        keywordId: 'kw_wholesale_coffee_beans',
        status: 'paused',
      });
      expect(first.confirmed).toMatchObject({
        keywordId: 'kw_wholesale_coffee_beans',
        text: 'wholesale coffee beans',
        status: 'paused',
        adGroupId: 'ag_coffee_beans',
        campaignId: 'camp_search_beans',
      });

      const repeat = await client.pauseKeyword('showcase', 'kw_wholesale_coffee_beans', 'pause-key-1');
      expect(repeat).toEqual(first);

      const { rows } = await client.getKeywords('showcase');
      const paused = rows.filter((row) => row.status === 'paused');
      expect(paused.map((row) => row.keywordId)).toEqual(['kw_wholesale_coffee_beans']);

      await expect(
        client.pauseKeyword('showcase', 'kw_missing', 'pause-key-missing'),
      ).rejects.toMatchObject({ status: 404, code: 'not_found' });
    });

    it('validates write bodies with JSON errors', async () => {
      const response = await raw('/v1/accounts/showcase/negative-keywords', {
        method: 'POST',
        headers: { 'Idempotency-Key': 'bad-body' },
        body: JSON.stringify({ keyword: '', matchType: 'fuzzy' }),
      });
      expect(response.status).toBe(400);
      const body = await readJson<{ error: { code: string; message: string } }>(response);
      expect(body.error.code).toBe('bad_request');
      expect(body.error.message.length).toBeGreaterThan(0);
    });

    it('returns JSON for malformed JSON and unknown routes', async () => {
      const malformed = await raw('/v1/accounts/showcase/negative-keywords', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'Idempotency-Key': 'k' },
        body: '{not json',
      });
      expect(malformed.status).toBe(400);
      expect((await readJson<{ error: { code: string } }>(malformed)).error.code).toBe('bad_request');

      const unknown = await raw('/v1/nope');
      expect(unknown.status).toBe(404);
      expect((await readJson<{ error: { code: string } }>(unknown)).error.code).toBe('not_found');
    });
  });

  describe('batches', () => {
    it('applies batch negatives and pauses with 207', async () => {
      const negResponse = await raw('/v1/accounts/showcase/negative-keywords/batch', {
        method: 'POST',
        body: JSON.stringify({
          items: [
            { keyword: 'free coffee vouchers', matchType: 'phrase', adGroupId: 'ag_coffee_deals' },
            { keyword: 'coffee sample box', matchType: 'exact', adGroupId: 'ag_coffee_deals' },
            { keyword: 'decaf', matchType: 'broad' },
          ],
        }),
      });
      expect(negResponse.status).toBe(207);
      const negBody = await readJson<{ results: Array<{ ok: boolean; changeId?: string; error?: { code: string } }> }>(negResponse);
      expect(negBody.results).toHaveLength(3);
      expect(negBody.results[0]!.ok).toBe(true);
      expect(negBody.results[1]!.ok).toBe(true);
      expect(negBody.results[2]!.ok).toBe(false);
      expect(negBody.results[2]!.error?.code).toBe('conflict');
      const negatives = await client.getNegatives('showcase');
      expect(negatives.rows.map((row) => row.keyword)).toEqual([
        'decaf',
        'free coffee vouchers',
        'coffee sample box',
      ]);

      const pauseResponse = await raw('/v1/accounts/showcase/keywords/pause/batch', {
        method: 'POST',
        body: JSON.stringify({
          items: [
            { keywordId: 'kw_wholesale_coffee_beans' },
            { keywordId: 'kw_single_origin_coffee' },
            { keywordId: 'kw_missing' },
          ],
        }),
      });
      expect(pauseResponse.status).toBe(207);
      const pauseBody = await readJson<{ results: Array<{ ok: boolean; error?: { code: string } }> }>(pauseResponse);
      expect(pauseBody.results.map((r) => r.ok)).toEqual([true, true, false]);
      expect(pauseBody.results[2]!.error?.code).toBe('not_found');
      const keywords = await client.getKeywords('showcase');
      expect(keywords.rows.filter((row) => row.status === 'paused')).toHaveLength(2);
    });

    it('supports batches through the client', async () => {
      const result = await client.addNegativeKeywordsBatch('showcase', [
        { keyword: 'free coffee vouchers', matchType: 'phrase', adGroupId: 'ag_coffee_deals' },
        { keyword: 'coffee sample box', matchType: 'exact', adGroupId: 'ag_coffee_deals' },
      ]);
      expect(result.status).toBe(207);
      expect(result.results.every((item) => item.ok)).toBe(true);
    });
  });

  describe('faults', () => {
    it('injects 429 with Retry-After and clears on DELETE', async () => {
      await client.setFaults('showcase', { mode: '429', retryAfterSeconds: 7 });
      const response = await raw('/v1/accounts/showcase/summary');
      expect(response.status).toBe(429);
      expect(response.headers.get('retry-after')).toBe('7');
      const body = await readJson<{ error: { code: string } }>(response);
      expect(body.error.code).toBe('rate_limited');

      await expect(client.getSummary('showcase')).rejects.toMatchObject({
        status: 429,
        code: 'rate_limited',
        retryAfterSeconds: 7,
      });

      await client.clearFaults('showcase');
      const ok = await raw('/v1/accounts/showcase/summary');
      expect(ok.status).toBe(200);
    });

    it('defaults Retry-After to 1 second', async () => {
      await client.setFaults('showcase', { mode: '429' });
      const response = await raw('/v1/accounts/showcase/summary');
      expect(response.status).toBe(429);
      expect(response.headers.get('retry-after')).toBe('1');
    });

    it('injects 401 and invalidates the presented issued token', async () => {
      const issued = await client.fetchToken();
      client.setToken(issued.token);
      await client.setFaults('showcase', { mode: '401' });

      const first = await raw('/v1/accounts/showcase/summary', { token: issued.token });
      expect(first.status).toBe(401);
      expect((await readJson<{ error: { code: string } }>(first)).error.code).toBe('unauthorized');

      await client.clearFaults('showcase');
      const reused = await raw('/v1/accounts/showcase/summary', { token: issued.token });
      expect(reused.status).toBe(401);

      const fresh = await client.fetchToken();
      const ok = await raw('/v1/accounts/showcase/summary', { token: fresh.token });
      expect(ok.status).toBe(200);
    });

    it('retries once with a refreshed token when 401 fault triggers, then surfaces the error', async () => {
      await client.setFaults('showcase', { mode: '401' });
      await expect(client.getSummary('showcase')).rejects.toMatchObject({
        status: 401,
        code: 'unauthorized',
      });
    });

    it('injects 500 without mutating and allows an idempotent retry', async () => {
      await client.setFaults('showcase', { mode: '500' });
      const input = { keyword: 'free coffee vouchers', matchType: 'phrase' as const, adGroupId: 'ag_coffee_deals' };

      await expect(client.addNegativeKeyword('showcase', input, 'retry-key')).rejects.toMatchObject({
        status: 500,
        code: 'internal_error',
      });

      await client.clearFaults('showcase');
      expect((await client.getNegatives('showcase')).rows).toHaveLength(1);
      const applied = await client.addNegativeKeyword('showcase', input, 'retry-key');
      expect(applied.status).toBe('applied');
      expect((await client.getNegatives('showcase')).rows).toHaveLength(2);

      const replayed = await client.addNegativeKeyword('showcase', input, 'retry-key');
      expect(replayed).toEqual(applied);
      expect((await client.getNegatives('showcase')).rows).toHaveLength(2);
    });

    it('injects partial batch failure: first item succeeds, rest fail', async () => {
      await client.setFaults('showcase', { mode: 'partial' });
      const response = await raw('/v1/accounts/showcase/negative-keywords/batch', {
        method: 'POST',
        body: JSON.stringify({
          items: [
            { keyword: 'coffee sample box', matchType: 'exact' },
            { keyword: 'coffee sample crate', matchType: 'exact' },
            { keyword: 'coffee sample bag', matchType: 'exact' },
          ],
        }),
      });
      expect(response.status).toBe(207);
      const body = await readJson<{ results: Array<{ ok: boolean; changeId?: string; error?: { code: string; message: string } }> }>(response);
      expect(body.results.map((r) => r.ok)).toEqual([true, false, false]);
      expect(body.results[0]!.changeId).toBeTruthy();
      expect(body.results[1]!.error?.code).toBe('internal_error');
      expect(body.results[2]!.error?.code).toBe('internal_error');

      const negatives = await client.getNegatives('showcase');
      expect(negatives.rows.map((row) => row.keyword)).toEqual(['decaf', 'coffee sample box']);

      const pauseResponse = await raw('/v1/accounts/showcase/keywords/pause/batch', {
        method: 'POST',
        body: JSON.stringify({
          items: [{ keywordId: 'kw_wholesale_coffee_beans' }, { keywordId: 'kw_single_origin_coffee' }],
        }),
      });
      expect(pauseResponse.status).toBe(207);
      const pauseBody = await readJson<{ results: Array<{ ok: boolean }> }>(pauseResponse);
      expect(pauseBody.results.map((r) => r.ok)).toEqual([true, false]);
    });

    it('does not apply partial faults to single writes', async () => {
      await client.setFaults('showcase', { mode: 'partial' });
      const result = await client.addNegativeKeyword(
        'showcase',
        { keyword: 'coffee sample box', matchType: 'exact' },
        'partial-single',
      );
      expect(result.status).toBe('applied');
    });

    it('injects read delay on reads only', async () => {
      await client.setFaults('showcase', { mode: 'delay', readDelayMs: 250 });

      const started = Date.now();
      await client.getSummary('showcase');
      const readElapsed = Date.now() - started;
      expect(readElapsed).toBeGreaterThanOrEqual(230);

      const writeStarted = Date.now();
      await client.addNegativeKeyword(
        'showcase',
        { keyword: 'coffee sample box', matchType: 'exact' },
        'delay-write',
      );
      const writeElapsed = Date.now() - writeStarted;
      expect(writeElapsed).toBeLessThan(200);
    });

    it('respects rate: 0 is deterministic no-fault', async () => {
      await client.setFaults('showcase', { mode: '500', rate: 0 });
      const summary = await client.getSummary('showcase');
      expect(summary.accountId).toBe('showcase');
    });

    it('honors retryAfterSeconds default and custom values', async () => {
      const config: FaultConfig = { mode: '429', retryAfterSeconds: 3 };
      await client.setFaults('showcase', config);
      const response = await raw('/v1/accounts/showcase/summary');
      expect(response.headers.get('retry-after')).toBe('3');
    });

    it('overrides faults per request with x-mock-fault', async () => {
      const override429 = await raw('/v1/accounts/showcase/summary', {
        headers: { 'x-mock-fault': '429' },
      });
      expect(override429.status).toBe(429);
      expect(override429.headers.get('retry-after')).toBeTruthy();

      const normal = await raw('/v1/accounts/showcase/summary');
      expect(normal.status).toBe(200);

      await client.setFaults('showcase', { mode: '500' });
      const overridden = await raw('/v1/accounts/showcase/summary', {
        headers: { 'x-mock-fault': 'none' },
      });
      expect(overridden.status).toBe(200);

      const writeOverride = await raw('/v1/accounts/showcase/negative-keywords', {
        method: 'POST',
        headers: { 'x-mock-fault': '500', 'Idempotency-Key': 'header-fault' },
        body: JSON.stringify({ keyword: 'coffee sample box', matchType: 'exact' }),
      });
      expect(writeOverride.status).toBe(500);
      await client.clearFaults('showcase');
      expect((await client.getNegatives('showcase')).rows).toHaveLength(1);

      const invalid = await raw('/v1/accounts/showcase/summary', {
        headers: { 'x-mock-fault': 'bogus' },
      });
      expect(invalid.status).toBe(400);
      expect((await readJson<{ error: { code: string } }>(invalid)).error.code).toBe('bad_request');
    });

    it('applies x-mock-fault delay override', async () => {
      const started = Date.now();
      const response = await raw('/v1/accounts/showcase/summary', {
        headers: { 'x-mock-fault': 'delay' },
      });
      expect(response.status).toBe(200);
      expect(Date.now() - started).toBeGreaterThanOrEqual(180);
    });

    it('keeps faults scoped to one account', async () => {
      await client.registerAccount(smallSpec('other'));
      await client.setFaults('showcase', { mode: '500' });
      const other = await client.getSummary('other');
      expect(other.accountId).toBe('other');
      await expect(client.getSummary('showcase')).rejects.toBeInstanceOf(MockAdsError);
    });
  });

  describe('accounts and reset', () => {
    it('registers a deterministic account spec and rejects duplicate ids', async () => {
      const spec = smallSpec('acct_custom');
      const registered = await client.registerAccount(spec);
      expect(registered).toEqual({ accountId: 'acct_custom' });

      const meta = await client.getAccount('acct_custom');
      expect(meta).toEqual({
        accountId: 'acct_custom',
        name: 'Custom Roasters',
        currency: 'USD',
        targetCac: 60,
        asOf: '2026-12-10',
        brandTerms: [],
      });

      const summary = await client.getSummary('acct_custom');
      expect(summary.window).toEqual({ from: '2026-11-11', to: '2026-12-10' });
      expect(summary.campaigns).toHaveLength(1);
      expect(summary.totals.days).toBe(30);

      const terms = await client.getSearchTerms('acct_custom');
      expect(terms.rows).toHaveLength(1);
      expect(terms.rows[0]!.text).toBe('custom coffee near me');

      await expect(client.registerAccount(spec)).rejects.toMatchObject({
        status: 409,
        code: 'conflict',
      });
      await expect(client.registerAccount(showcaseScenario())).rejects.toMatchObject({
        status: 409,
        code: 'conflict',
      });
    });

    it('rejects malformed account specs', async () => {
      const response = await raw('/v1/_accounts', {
        method: 'POST',
        body: JSON.stringify({ spec: { id: 'broken', name: 'Broken' } }),
      });
      expect(response.status).toBe(400);
      expect((await readJson<{ error: { code: string } }>(response)).error.code).toBe('bad_request');
    });

    it('resets showcase state, drops dynamic accounts, and clears faults and tokens', async () => {
      const spec = smallSpec('acct_temp');
      await client.registerAccount(spec);
      await client.addNegativeKeyword(
        'acct_temp',
        { keyword: 'custom negative', matchType: 'exact' },
        'reset-temp',
      );
      await client.pauseKeyword('showcase', 'kw_wholesale_coffee_beans', 'reset-pause');
      await client.setFaults('showcase', { mode: '500' });
      const issued = await client.fetchToken();

      const reset = await client.reset();
      expect(reset).toEqual({ ok: true });

      await expect(client.getAccount('acct_temp')).rejects.toMatchObject({ status: 404 });
      const keywords = await client.getKeywords('showcase');
      expect(keywords.rows.every((row) => row.status === 'enabled')).toBe(true);
      const negatives = await client.getNegatives('showcase');
      expect(negatives.rows.map((row) => row.keyword)).toEqual(['decaf']);
      const summary = await client.getSummary('showcase');
      expect(summary.accountId).toBe('showcase');

      const stale = await raw('/v1/accounts/showcase/summary', { token: issued.token });
      expect(stale.status).toBe(401);
    });
  });
});

describe('mock ads token expiry', () => {
  let server: MockServer;
  let now = 1_800_000_000_000;

  beforeAll(async () => {
    server = await startMockServer({ staticToken: TOKEN, now: () => now });
  });

  afterAll(async () => {
    await server.close();
  });

  it('rejects issued tokens after 5 minutes and keeps accepting the static token', async () => {
    const response = await fetch(`${server.url}/v1/auth/token`, { method: 'POST' });
    const issued = (await response.json()) as { token: string; expiresAt: string };

    const fresh = await fetch(`${server.url}/v1/accounts/showcase`, {
      headers: { authorization: `Bearer ${issued.token}` },
    });
    expect(fresh.status).toBe(200);

    now += 5 * 60 * 1000 + 1;

    const expired = await fetch(`${server.url}/v1/accounts/showcase`, {
      headers: { authorization: `Bearer ${issued.token}` },
    });
    expect(expired.status).toBe(401);

    const staticToken = await fetch(`${server.url}/v1/accounts/showcase`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(staticToken.status).toBe(200);
  });
});
