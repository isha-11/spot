import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MockAdsClient, type KeywordRow, type SearchTermRow } from '../lib/mock-ads-client';
import { buildScenario } from '../lib/scenarios';
import type { MetricTotals } from '../lib/types';
import { validateProposal, type ProposalInput, type ValidationContext } from '../lib/validator';
import { startMockServer, type MockServer } from './helpers/mock-server';

const TOKEN = 'test-token';
const ACCOUNT = 'showcase';
const FROM = '2026-11-17';
const TO = '2026-12-16';
const JUDGED_TO = '2026-12-13';

function metricValues(metrics: MetricTotals): Record<string, string | number | null> {
  return {
    impressions: metrics.impressions,
    clicks: metrics.clicks,
    cost: metrics.cost,
    conversions: metrics.conversions,
    conversionValue: metrics.conversionValue,
    ctr: metrics.ctr,
    cpa: metrics.cpa,
    roas: metrics.roas,
    days: metrics.days,
    leadQuality: metrics.leadQuality,
  };
}

function summaryMetrics(metrics: MetricTotals): Record<string, string | number> {
  const out: Record<string, string | number> = {
    impressions: metrics.impressions,
    clicks: metrics.clicks,
    cost: metrics.cost,
    conversions: metrics.conversions,
    conversionValue: metrics.conversionValue,
    ctr: metrics.ctr,
    days: metrics.days,
  };
  if (metrics.cpa !== null) out.cpa = metrics.cpa;
  if (metrics.roas !== null) out.roas = metrics.roas;
  if (metrics.leadQuality !== null) out.leadQuality = metrics.leadQuality;
  return out;
}

function negativeInput(
  st: SearchTermRow,
  overrides: Partial<ProposalInput['target']> = {},
  window = { from: FROM, to: TO },
): ProposalInput {
  return {
    type: 'add_negative_keyword',
    target: {
      accountId: ACCOUNT,
      keyword: st.text,
      matchType: 'phrase',
      adGroupId: st.adGroupId,
      ...overrides,
    },
    reason: `Search term "${st.text}" spent ${st.metrics.cost} with zero conversions in the judged window.`,
    evidence: {
      rows: [
        {
          source: 'search_term',
          id: st.searchTermId,
          values: metricValues(st.metrics),
        },
      ],
      metrics: summaryMetrics(st.metrics),
      window,
    },
  };
}

function pauseInput(
  kw: KeywordRow,
  overrides: Partial<ProposalInput['target']> = {},
  window = { from: FROM, to: TO },
): ProposalInput {
  return {
    type: 'pause_keyword',
    target: {
      accountId: ACCOUNT,
      keywordId: kw.keywordId,
      keyword: kw.text,
      ...overrides,
    },
    reason: `Keyword "${kw.text}" spent ${kw.metrics.cost} with zero conversions in the judged window.`,
    evidence: {
      rows: [
        {
          source: 'keyword',
          id: kw.keywordId,
          values: metricValues(kw.metrics),
        },
      ],
      metrics: summaryMetrics(kw.metrics),
      window,
    },
  };
}

describe('validator', () => {
  let server: MockServer;
  let client: MockAdsClient;

  beforeAll(async () => {
    server = await startMockServer({ staticToken: TOKEN });
    client = new MockAdsClient({ baseUrl: server.url, token: TOKEN });

    const custom = buildScenario({
      id: 'validator_cases',
      name: 'Validator Cases',
      seed: 314,
      asOf: TO,
      targetCac: 45,
      days: 30,
      campaigns: [
        {
          id: 'c1',
          name: 'Core',
          dailyBudget: 30,
          adGroups: [
            {
              id: 'g1',
              name: 'Main',
              keywords: [
                {
                  id: 'k_lag',
                  text: 'lag keyword',
                  matchType: 'exact',
                  clicksPerDay: 4.5,
                  cpc: 1.4,
                  cvr: 0,
                  overrides: { '5': { conversions: 1, conversionValue: 20 } },
                },
                {
                  id: 'k_keep',
                  text: 'keep keyword',
                  matchType: 'exact',
                  clicksPerDay: 3,
                  cpc: 1.5,
                  cvr: 0,
                  overrides: { '-1': { conversions: 2, conversionValue: 250 } },
                },
                {
                  id: 'k_paused',
                  text: 'paused keyword',
                  matchType: 'exact',
                  status: 'paused',
                  clicksPerDay: 3,
                  cpc: 1.5,
                  cvr: 0,
                },
              ],
              searchTerms: [
                {
                  id: 's_lag',
                  text: 'lag keyword',
                  keywordId: 'k_lag',
                  clicksPerDay: 4.5,
                  cpc: 1.4,
                  cvr: 0,
                  overrides: { '5': { conversions: 1, conversionValue: 20 } },
                },
                {
                  id: 's_keep',
                  text: 'keep keyword',
                  keywordId: 'k_keep',
                  clicksPerDay: 3,
                  cpc: 1.5,
                  cvr: 0,
                  overrides: { '-1': { conversions: 2, conversionValue: 250 } },
                },
              ],
            },
          ],
        },
      ],
    });
    await client.registerAccount(custom);
  });

  afterAll(async () => {
    await server.close();
  });

  const ctx = (accountId = ACCOUNT): ValidationContext => ({
    accountId,
    turnId: 'turn_validator_test',
    mockAds: client,
  });

  async function searchTerms(accountId = ACCOUNT, to = TO): Promise<SearchTermRow[]> {
    return (await client.getSearchTerms(accountId, { from: FROM, to })).rows;
  }

  async function keywords(accountId = ACCOUNT, to = TO): Promise<KeywordRow[]> {
    return (await client.getKeywords(accountId, { from: FROM, to })).rows;
  }

  it('accepts a valid negative keyword proposal (free coffee vouchers)', async () => {
    const st = (await searchTerms()).find((row) => row.text === 'free coffee vouchers')!;
    expect(st).toBeDefined();
    expect(st.metrics.clicks).toBeGreaterThanOrEqual(30);
    const result = await validateProposal(negativeInput(st), ctx());
    expect(result).toEqual({ ok: true, notes: [] });
  });

  it('accepts a valid pause keyword proposal (wholesale coffee beans)', async () => {
    const kw = (await keywords()).find((row) => row.keywordId === 'kw_wholesale_coffee_beans')!;
    expect(kw).toBeDefined();
    expect(kw.metrics.cost).toBeGreaterThanOrEqual(90);
    const result = await validateProposal(pauseInput(kw), ctx());
    expect(result).toEqual({ ok: true, notes: [] });
  });

  it('rejects a proposal with a wrong cited number', async () => {
    const st = (await searchTerms()).find((row) => row.text === 'free coffee vouchers')!;
    const input = negativeInput(st);
    input.evidence.rows[0]!.values.clicks = st.metrics.clicks + 1;
    const result = await validateProposal(input, ctx());
    expect(result.ok).toBe(false);
    expect(result.notes.join(' ')).toMatch(/clicks.*cited/i);

    const input2 = negativeInput(st);
    input2.evidence.rows[0]!.values.cost = st.metrics.cost + 0.05;
    const result2 = await validateProposal(input2, ctx());
    expect(result2.ok).toBe(false);
    expect(result2.notes.join(' ')).toMatch(/cost/i);

    const input3 = negativeInput(st);
    input3.evidence.metrics = { ...input3.evidence.metrics, clicks: st.metrics.clicks + 2 };
    const result3 = await validateProposal(input3, ctx());
    expect(result3.ok).toBe(false);
    expect(result3.notes.join(' ')).toMatch(/evidence\.metrics/i);
  });

  it('accepts money citations within tolerance and rejects ratios outside tolerance', async () => {
    const st = (await searchTerms()).find((row) => row.text === 'free coffee vouchers')!;
    const withinMoney = negativeInput(st);
    withinMoney.evidence.rows[0]!.values.cost = st.metrics.cost + 0.009;
    expect((await validateProposal(withinMoney, ctx())).ok).toBe(true);

    const badRatio = negativeInput(st);
    badRatio.evidence.rows[0]!.values.ctr = st.metrics.ctr + 0.001;
    const result = await validateProposal(badRatio, ctx());
    expect(result.ok).toBe(false);
    expect(result.notes.join(' ')).toMatch(/ctr/i);
  });

  it('rejects brand terms for both negation and pause', async () => {
    const st = (await searchTerms()).find((row) => row.text === 'northwind coffee')!;
    const negative = negativeInput(st, { matchType: 'phrase', adGroupId: st.adGroupId });
    const negativeResult = await validateProposal(negative, ctx());
    expect(negativeResult.ok).toBe(false);
    expect(negativeResult.notes.join(' ')).toMatch(/brand/i);

    const kw = (await keywords()).find((row) => row.keywordId === 'kw_northwind_coffee')!;
    const pauseResult = await validateProposal(pauseInput(kw), ctx());
    expect(pauseResult.ok).toBe(false);
    expect(pauseResult.notes.join(' ')).toMatch(/brand/i);
  });

  it('rejects a duplicate existing negative keyword (decaf)', async () => {
    const st = (await searchTerms()).find((row) => row.searchTermId === 'st_decaf_coffee_beans')!;
    const input = negativeInput(st, {
      keyword: 'decaf',
      matchType: 'broad',
      adGroupId: undefined,
    });
    const result = await validateProposal(input, ctx());
    expect(result.ok).toBe(false);
    expect(result.notes.join(' ')).toMatch(/duplicate/i);
    expect(result.notes.join(' ')).not.toMatch(/not found/i);
  });

  it('rejects pausing an already paused keyword', async () => {
    const kw = (await keywords('validator_cases')).find((row) => row.keywordId === 'k_paused')!;
    const input = pauseInput(kw);
    input.target.accountId = 'validator_cases';
    const result = await validateProposal(input, ctx('validator_cases'));
    expect(result.ok).toBe(false);
    expect(result.notes.join(' ')).toMatch(/already paused/i);
  });

  it('rejects a low-volume term', async () => {
    const st = (await searchTerms()).find((row) => row.text === 'single origin coffee')!;
    expect(st.metrics.clicks).toBeLessThan(30);
    const result = await validateProposal(negativeInput(st), ctx());
    expect(result.ok).toBe(false);
    expect(result.notes.join(' ')).toMatch(/clicks/i);
    expect(result.notes.join(' ')).toMatch(/at least 30/i);
  });

  it('rejects cutting a high-value term whose conversion value >= spend', async () => {
    const st = (await searchTerms('validator_cases')).find((row) => row.searchTermId === 's_keep')!;
    const negative = negativeInput(st);
    negative.target.accountId = 'validator_cases';
    const negativeResult = await validateProposal(negative, ctx('validator_cases'));
    expect(negativeResult.ok).toBe(false);
    expect(negativeResult.notes.join(' ')).toMatch(/conversion value.*>= spend/i);

    const kw = (await keywords('validator_cases')).find((row) => row.keywordId === 'k_keep')!;
    const pause = pauseInput(kw);
    pause.target.accountId = 'validator_cases';
    const pauseResult = await validateProposal(pause, ctx('validator_cases'));
    expect(pauseResult.ok).toBe(false);
    expect(pauseResult.notes.join(' ')).toMatch(/conversion value.*>= spend/i);
  });

  it('rejects pausing a keyword with conversions in the judged window (conversion lag)', async () => {
    const kw = (await keywords('validator_cases')).find((row) => row.keywordId === 'k_lag')!;
    const input = pauseInput(kw);
    input.target.accountId = 'validator_cases';
    const result = await validateProposal(input, ctx('validator_cases'));
    expect(result.ok).toBe(false);
    expect(result.notes.join(' ')).toMatch(/conversions in the judged window/i);
    expect(result.notes.join(' ')).not.toMatch(/conversion value/i);
  });

  it('rejects evidence outside the audit window', async () => {
    const st = (await searchTerms()).find((row) => row.text === 'free coffee vouchers')!;
    const outside = negativeInput(st, {}, { from: '2026-10-01', to: '2026-11-16' });
    const result = await validateProposal(outside, ctx());
    expect(result.ok).toBe(false);
    expect(result.notes.join(' ')).toMatch(/outside the audit window/i);

    const future = negativeInput(st, {}, { from: FROM, to: '2026-12-17' });
    const resultFuture = await validateProposal(future, ctx());
    expect(resultFuture.ok).toBe(false);
    expect(resultFuture.notes.join(' ')).toMatch(/outside the audit window/i);
  });

  it('rejects missing rows, unknown targets, missing evidence and pause volume failures', async () => {
    const st = (await searchTerms()).find((row) => row.text === 'free coffee vouchers')!;

    const unknownTerm = negativeInput(st, { keyword: 'does not exist anywhere' });
    const unknownResult = await validateProposal(unknownTerm, ctx());
    expect(unknownResult.ok).toBe(false);
    expect(unknownResult.notes.join(' ')).toMatch(/not found/i);

    const missingRow = negativeInput(st);
    missingRow.evidence.rows[0]!.id = 'st_missing';
    const missingRowResult = await validateProposal(missingRow, ctx());
    expect(missingRowResult.ok).toBe(false);
    expect(missingRowResult.notes.join(' ')).toMatch(/does not exist/i);

    const noEvidence = negativeInput(st);
    noEvidence.evidence.rows = [];
    const noEvidenceResult = await validateProposal(noEvidence, ctx());
    expect(noEvidenceResult.ok).toBe(false);
    expect(noEvidenceResult.notes.join(' ')).toMatch(/evidence\.rows/i);

    const emptyReason = negativeInput(st);
    emptyReason.reason = '   ';
    const emptyReasonResult = await validateProposal(emptyReason, ctx());
    expect(emptyReasonResult.ok).toBe(false);
    expect(emptyReasonResult.notes.join(' ')).toMatch(/reason/i);

    const lowSpendKw = (await keywords()).find((row) => row.keywordId === 'kw_coffee_beans_near_me')!;
    const lowSpendResult = await validateProposal(pauseInput(lowSpendKw), ctx());
    expect(lowSpendResult.ok).toBe(false);
    expect(lowSpendResult.notes.join(' ')).toMatch(/spend/i);

    const unknownKeyword = pauseInput(lowSpendKw, { keywordId: 'kw_missing' });
    const unknownKeywordResult = await validateProposal(unknownKeyword, ctx());
    expect(unknownKeywordResult.ok).toBe(false);
    expect(unknownKeywordResult.notes.join(' ')).toMatch(/not found/i);

    const wrongAccount = negativeInput(st, { accountId: 'other_account' });
    const wrongAccountResult = await validateProposal(wrongAccount, ctx());
    expect(wrongAccountResult.ok).toBe(false);
    expect(wrongAccountResult.notes.join(' ')).toMatch(/does not match/i);
  });

  it('uses the judged window for conversions: a recent conversion does not block a negative', async () => {
    const judgedTo = JUDGED_TO;
    const st = (await searchTerms('validator_cases')).find((row) => row.searchTermId === 's_keep')!;
    const judged = (await searchTerms('validator_cases', judgedTo)).find(
      (row) => row.searchTermId === 's_keep',
    )!;
    expect(judged.metrics.conversions).toBe(0);
    // s_keep has conversions only in the ignored last 3 days; it fails only the keep rule.
    const input = negativeInput(st);
    input.target.accountId = 'validator_cases';
    const result = await validateProposal(input, ctx('validator_cases'));
    expect(result.ok).toBe(false);
    expect(result.notes.join(' ')).not.toMatch(/conversions in the judged window/i);
    expect(result.notes.join(' ')).toMatch(/conversion value.*>= spend/i);
  });
});
