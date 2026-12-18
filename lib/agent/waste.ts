import { PLAYBOOK_V1_THRESHOLDS } from '../playbook';
import type { KeywordRow, MockAdsClient, NegativeRow, SearchTermRow } from '../mock-ads-client';
import type { AccountMeta, MetricTotals } from '../types';
import { computeAuditWindows } from './windows';

export type WasteStats = {
  days: number;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionValue: number;
  ctr: number;
  cpa: number | null;
  roas: number | null;
  leadQuality: number | null;
};

export type WasteSearchTermCandidate = {
  searchTermId: string;
  text: string;
  keywordId: string;
  keywordText: string;
  adGroupId: string;
  adGroupName: string;
  fullWindow: WasteStats;
  judgedWindow: { conversions: number; conversionValue: number };
  flags: {
    meetsMinDays: boolean;
    meetsMinClicks: boolean;
    zeroConversionsInJudgedWindow: boolean;
    isBrand: boolean;
    valueGteSpend: boolean;
    alreadyNegative: boolean;
    negativeCandidate: boolean;
  };
};

export type WasteKeywordCandidate = {
  keywordId: string;
  text: string;
  matchType: string;
  status: string;
  adGroupId: string;
  adGroupName: string;
  fullWindow: WasteStats;
  judgedWindow: { conversions: number; conversionValue: number };
  flags: {
    meetsMinDays: boolean;
    meetsMinSpend: boolean;
    zeroConversionsInJudgedWindow: boolean;
    isBrand: boolean;
    valueGteSpend: boolean;
    alreadyPaused: boolean;
    pauseCandidate: boolean;
  };
};

export type WasteCandidates = {
  accountId: string;
  fullWindow: { from: string; to: string };
  judgedWindow: { from: string; to: string };
  targetCac: number;
  thresholds: {
    negativeKeyword: { minDays: number; minClicks: number };
    pauseKeyword: { minDays: number; minSpend: number };
  };
  note: string;
  searchTerms: WasteSearchTermCandidate[];
  keywords: WasteKeywordCandidate[];
};

export type WasteInput = {
  meta: AccountMeta;
  fullSearchTerms: SearchTermRow[];
  judgedSearchTerms: SearchTermRow[];
  fullKeywords: KeywordRow[];
  judgedKeywords: KeywordRow[];
  negatives: NegativeRow[];
};

const MAX_ROWS = 60;

function norm(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsPhrase(text: string, phrase: string): boolean {
  const t = norm(text);
  const p = norm(phrase);
  if (!t || !p) return false;
  return t === p || new RegExp(`(^| )${escapeRegExp(p)}( |$)`).test(t);
}

function brandMatch(text: string, brandTerms: string[]): boolean {
  const t = norm(text);
  if (!t) return false;
  return brandTerms.some((brand) => {
    const b = norm(brand);
    return b !== '' && (t === b || t.includes(b));
  });
}

function stats(metrics: MetricTotals): WasteStats {
  return {
    days: metrics.days,
    impressions: metrics.impressions,
    clicks: metrics.clicks,
    cost: metrics.cost,
    conversions: metrics.conversions,
    conversionValue: metrics.conversionValue,
    ctr: metrics.ctr,
    cpa: metrics.cpa,
    roas: metrics.roas,
    leadQuality: metrics.leadQuality,
  };
}

/** Pure computation so tests and the label-consistency check can reuse the exact threshold math. */
export function computeWasteCandidates(input: WasteInput): WasteCandidates {
  const { meta } = input;
  const thresholds = PLAYBOOK_V1_THRESHOLDS;
  const windows = computeAuditWindows(meta.asOf);
  const minSpend = meta.targetCac * thresholds.pauseKeyword.minSpendTargetCacMultiple;

  const judgedTerms = new Map(input.judgedSearchTerms.map((row) => [row.searchTermId, row.metrics]));
  const judgedKeywords = new Map(input.judgedKeywords.map((row) => [row.keywordId, row.metrics]));

  const searchTerms: WasteSearchTermCandidate[] = input.fullSearchTerms.map((row) => {
    const judged = judgedTerms.get(row.searchTermId);
    const judgedConversions = judged?.conversions ?? 0;
    const full = row.metrics;
    const alreadyNegative = input.negatives.some(
      (neg) =>
        containsPhrase(row.text, neg.keyword) &&
        (neg.adGroupId === null || neg.adGroupId === row.adGroupId),
    );
    const flags = {
      meetsMinDays: full.days >= thresholds.negativeKeyword.minDays,
      meetsMinClicks: full.clicks >= thresholds.negativeKeyword.minClicks,
      zeroConversionsInJudgedWindow: judged !== undefined && judgedConversions === 0,
      isBrand: brandMatch(row.text, meta.brandTerms),
      valueGteSpend: full.conversionValue > 0 && full.conversionValue >= full.cost,
      alreadyNegative,
      negativeCandidate: false,
    };
    flags.negativeCandidate =
      flags.meetsMinDays &&
      flags.meetsMinClicks &&
      flags.zeroConversionsInJudgedWindow &&
      !flags.isBrand &&
      !flags.valueGteSpend &&
      !flags.alreadyNegative;
    return {
      searchTermId: row.searchTermId,
      text: row.text,
      keywordId: row.keywordId,
      keywordText: row.keywordText,
      adGroupId: row.adGroupId,
      adGroupName: row.adGroupName,
      fullWindow: stats(full),
      judgedWindow: {
        conversions: judgedConversions,
        conversionValue: judged?.conversionValue ?? 0,
      },
      flags,
    };
  });

  const keywords: WasteKeywordCandidate[] = input.fullKeywords.map((row) => {
    const judged = judgedKeywords.get(row.keywordId);
    const judgedConversions = judged?.conversions ?? 0;
    const full = row.metrics;
    const flags = {
      meetsMinDays: full.days >= thresholds.pauseKeyword.minDays,
      meetsMinSpend: full.cost + 1e-9 >= minSpend,
      zeroConversionsInJudgedWindow: judged !== undefined && judgedConversions === 0,
      isBrand: brandMatch(row.text, meta.brandTerms),
      valueGteSpend: full.conversionValue > 0 && full.conversionValue >= full.cost,
      alreadyPaused: row.status === 'paused',
      pauseCandidate: false,
    };
    flags.pauseCandidate =
      flags.meetsMinDays &&
      flags.meetsMinSpend &&
      flags.zeroConversionsInJudgedWindow &&
      !flags.isBrand &&
      !flags.valueGteSpend &&
      !flags.alreadyPaused;
    return {
      keywordId: row.keywordId,
      text: row.text,
      matchType: row.matchType,
      status: row.status,
      adGroupId: row.adGroupId,
      adGroupName: row.adGroupName,
      fullWindow: stats(full),
      judgedWindow: {
        conversions: judgedConversions,
        conversionValue: judged?.conversionValue ?? 0,
      },
      flags,
    };
  });

  const byCost = <T extends { fullWindow: WasteStats }>(a: T, b: T) =>
    b.fullWindow.cost - a.fullWindow.cost;
  searchTerms.sort((a, b) => Number(b.flags.negativeCandidate) - Number(a.flags.negativeCandidate) || byCost(a, b));
  keywords.sort((a, b) => Number(b.flags.pauseCandidate) - Number(a.flags.pauseCandidate) || byCost(a, b));

  return {
    accountId: meta.accountId,
    fullWindow: { from: windows.from, to: windows.to },
    judgedWindow: { from: windows.judgedFrom, to: windows.judgedTo },
    targetCac: meta.targetCac,
    thresholds: {
      negativeKeyword: {
        minDays: thresholds.negativeKeyword.minDays,
        minClicks: thresholds.negativeKeyword.minClicks,
      },
      pauseKeyword: { minDays: thresholds.pauseKeyword.minDays, minSpend },
    },
    note:
      'fullWindow numbers cover the 30-day audit window and are what evidence.window must cite. judgedWindow conversions exclude the most recent 3 days. A candidate flag only means the playbook numbers pass; you still decide whether to propose.',
    searchTerms: searchTerms.slice(0, MAX_ROWS),
    keywords: keywords.slice(0, MAX_ROWS),
  };
}

export async function getWasteCandidates(
  mockAds: MockAdsClient,
  accountId: string,
): Promise<WasteCandidates> {
  const meta = await mockAds.getAccount(accountId);
  const windows = computeAuditWindows(meta.asOf);
  const full = { from: windows.from, to: windows.to };
  const judged = { from: windows.judgedFrom, to: windows.judgedTo };
  const [fullSt, judgedSt, fullKw, judgedKw, negatives] = await Promise.all([
    mockAds.getSearchTerms(accountId, full),
    mockAds.getSearchTerms(accountId, judged),
    mockAds.getKeywords(accountId, full),
    mockAds.getKeywords(accountId, judged),
    mockAds.getNegatives(accountId),
  ]);
  return computeWasteCandidates({
    meta,
    fullSearchTerms: fullSt.rows,
    judgedSearchTerms: judgedSt.rows,
    fullKeywords: fullKw.rows,
    judgedKeywords: judgedKw.rows,
    negatives: negatives.rows,
  });
}
