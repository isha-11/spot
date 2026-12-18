import type {
  KeywordRow,
  MockAdsClient,
  SearchTermRow,
} from './mock-ads-client';
import { PLAYBOOK_V1_THRESHOLDS } from './playbook';
import { addDays } from './scenarios';
import type {
  ChangeType,
  EvidenceRow,
  MetricTotals,
  ProposalEvidence,
  ProposalTarget,
} from './types';

export type ProposalInput = {
  type: ChangeType;
  target: ProposalTarget;
  reason: string;
  evidence: ProposalEvidence;
};

export type ValidationContext = {
  accountId: string;
  turnId: string;
  mockAds: MockAdsClient;
};

export type ValidationResult = {
  ok: boolean;
  notes: string[];
};

const ALLOWED_TYPES = new Set<string>(['add_negative_keyword', 'pause_keyword']);
const MATCH_TYPES = new Set<string>(['exact', 'phrase', 'broad']);
const EVIDENCE_SOURCES = new Set<string>(['search_term', 'keyword', 'account']);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const MONEY_KEYS = new Set(['cost', 'conversionValue']);
const RATIO_KEYS = new Set(['ctr', 'cpa', 'roas', 'leadQuality']);
const INT_KEYS = new Set(['impressions', 'clicks', 'conversions', 'days']);
const KNOWN_METRIC_KEYS = new Set([...MONEY_KEYS, ...RATIO_KEYS, ...INT_KEYS]);

const MONEY_TOLERANCE = 0.01;
const RATIO_TOLERANCE = 0.0001;

export function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// A negative keyword matches a search term when it equals it, or when the search
// term contains the keyword as a whole-word phrase (e.g. "decaf" matches "decaf coffee beans").
function searchTermMatchesKeyword(searchTermText: string, keyword: string): 'exact' | 'contains' | null {
  const st = normalizeText(searchTermText);
  const kw = normalizeText(keyword);
  if (!st || !kw) return null;
  if (st === kw) return 'exact';
  const pattern = new RegExp(`(^| )${escapeRegExp(kw)}( |$)`);
  return pattern.test(st) ? 'contains' : null;
}

function isBrandTerm(text: string, brandTerms: string[]): string | null {
  const normalized = normalizeText(text);
  if (!normalized) return null;
  for (const brand of brandTerms) {
    const b = normalizeText(brand);
    if (!b) continue;
    if (normalized === b || normalized.includes(b)) return brand;
  }
  return null;
}

function parseNumeric(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function realMetricValue(metrics: MetricTotals, key: string): string | number | null | undefined {
  if (!KNOWN_METRIC_KEYS.has(key)) return undefined;
  return (metrics as unknown as Record<string, string | number | null>)[key];
}

export function checkMetricValue(
  key: string,
  cited: unknown,
  real: string | number | null | undefined,
): string | null {
  if (!KNOWN_METRIC_KEYS.has(key)) return null;
  if (real === undefined) return null;

  if (MONEY_KEYS.has(key) || RATIO_KEYS.has(key)) {
    if (real === null) {
      if (cited === null) return null;
      return `${key} is null in the data but evidence cites ${JSON.stringify(cited)}`;
    }
    const citedNumber = parseNumeric(cited);
    if (citedNumber === null) {
      return `${key} evidence value ${JSON.stringify(cited)} is not a number (data has ${real})`;
    }
    const realNumber = Number(real);
    const tolerance = MONEY_KEYS.has(key) ? MONEY_TOLERANCE : RATIO_TOLERANCE;
    if (Math.abs(citedNumber - realNumber) > tolerance + 1e-9) {
      return `${key} cited as ${citedNumber} but data has ${realNumber} (tolerance ${tolerance})`;
    }
    return null;
  }

  if (INT_KEYS.has(key)) {
    const citedNumber = parseNumeric(cited);
    if (citedNumber === null || !Number.isInteger(citedNumber)) {
      return `${key} evidence value ${JSON.stringify(cited)} is not an integer (data has ${real})`;
    }
    const realNumber = Number(real);
    if (citedNumber !== realNumber) {
      return `${key} cited as ${citedNumber} but data has ${realNumber}`;
    }
    return null;
  }

  return null;
}

type RangeData = {
  searchTerms: SearchTermRow[];
  keywords: KeywordRow[];
};

function emptyRange(): RangeData {
  return { searchTerms: [], keywords: [] };
}

export async function validateProposal(
  input: ProposalInput,
  ctx: ValidationContext,
): Promise<ValidationResult> {
  const notes: string[] = [];
  const thresholds = PLAYBOOK_V1_THRESHOLDS;

  if (!input || typeof input !== 'object') {
    return { ok: false, notes: ['proposal input is required'] };
  }

  const type = input.type;
  if (typeof type !== 'string' || !ALLOWED_TYPES.has(type)) {
    notes.push(`unsupported change type: ${String(type)}`);
  }

  const target = input.target;
  if (!target || typeof target !== 'object' || Array.isArray(target)) {
    notes.push('target is required');
  } else {
    if (typeof target.accountId !== 'string' || !target.accountId.trim()) {
      notes.push('target.accountId is required');
    } else if (target.accountId !== ctx.accountId) {
      notes.push(`target.accountId ${target.accountId} does not match turn account ${ctx.accountId}`);
    }
  }

  if (typeof input.reason !== 'string' || input.reason.trim().length === 0) {
    notes.push('reason is required and must not be empty');
  }

  const evidence = input.evidence;
  const evidenceRows: EvidenceRow[] = [];
  let evidenceWindow: { from: string; to: string } | null = null;
  if (!evidence || typeof evidence !== 'object') {
    notes.push('evidence is required');
  } else {
    if (!Array.isArray(evidence.rows) || evidence.rows.length === 0) {
      notes.push('evidence.rows must contain at least one row');
    } else {
      evidenceRows.push(...evidence.rows);
    }
    const window = evidence.window;
    if (
      !window ||
      typeof window !== 'object' ||
      typeof window.from !== 'string' ||
      typeof window.to !== 'string' ||
      !DATE_RE.test(window.from) ||
      !DATE_RE.test(window.to)
    ) {
      notes.push('evidence.window must have from and to dates in YYYY-MM-DD format');
    } else if (window.from > window.to) {
      notes.push(`evidence.window.from ${window.from} is after to ${window.to}`);
    } else {
      evidenceWindow = { from: window.from, to: window.to };
    }
    if (evidence.metrics !== undefined && (typeof evidence.metrics !== 'object' || evidence.metrics === null || Array.isArray(evidence.metrics))) {
      notes.push('evidence.metrics must be an object');
    }
  }

  let meta;
  try {
    meta = await ctx.mockAds.getAccount(ctx.accountId);
  } catch (error) {
    return {
      ok: false,
      notes: [
        ...notes,
        `unable to load account metadata: ${error instanceof Error ? error.message : String(error)}`,
      ],
    };
  }

  const auditDays = thresholds.auditWindowDays;
  const lagDays = thresholds.judgedWindowEndsDaysBeforeAsOf ?? thresholds.conversionLagDays;
  const auditFrom = addDays(meta.asOf, -(auditDays - 1));
  const auditTo = meta.asOf;
  const judgedTo = addDays(meta.asOf, -lagDays);
  const fullWindow = { from: auditFrom, to: auditTo };
  const judgedWindow = { from: auditFrom, to: judgedTo };

  if (evidenceWindow) {
    if (evidenceWindow.from < auditFrom || evidenceWindow.to > auditTo) {
      notes.push(
        `evidence.window ${evidenceWindow.from}..${evidenceWindow.to} is outside the audit window ${auditFrom}..${auditTo}`,
      );
      evidenceWindow = null;
    }
  }

  const rangeCache = new Map<string, RangeData>();
  const loadRange = async (range: { from: string; to: string }): Promise<RangeData> => {
    const key = `${range.from}|${range.to}`;
    const cached = rangeCache.get(key);
    if (cached) return cached;
    const [st, kw] = await Promise.all([
      ctx.mockAds.getSearchTerms(ctx.accountId, { from: range.from, to: range.to }),
      ctx.mockAds.getKeywords(ctx.accountId, { from: range.from, to: range.to }),
    ]);
    const data: RangeData = { searchTerms: st.rows, keywords: kw.rows };
    rangeCache.set(key, data);
    return data;
  };

  // Target rules -----------------------------------------------------------
  let targetEvidenceMetrics: MetricTotals | null = null;

  const isNegative = type === 'add_negative_keyword';
  const isPause = type === 'pause_keyword';

  if (target && typeof target === 'object' && (isNegative || isPause)) {
    if (isNegative) {
      const keyword = typeof target.keyword === 'string' ? target.keyword.trim() : '';
      if (!keyword) {
        notes.push('target.keyword is required for add_negative_keyword');
      }
      const matchType = target.matchType;
      if (typeof matchType !== 'string' || !MATCH_TYPES.has(matchType)) {
        notes.push('target.matchType must be one of exact, phrase, broad');
      }
      if (target.adGroupId !== undefined && (typeof target.adGroupId !== 'string' || !target.adGroupId.trim())) {
        notes.push('target.adGroupId must be a non-empty string when provided');
      }

      if (keyword) {
        const brand = isBrandTerm(keyword, meta.brandTerms);
        if (brand) {
          notes.push(`target "${keyword}" is a protected brand term (${brand}); brand terms are never negated`);
        }

        const fullRange = await loadRange(fullWindow);
        const judgedRange = judgedWindow.from <= judgedWindow.to ? await loadRange(judgedWindow) : emptyRange();

        const adGroupFilter =
          typeof target.adGroupId === 'string' && target.adGroupId.trim() ? target.adGroupId.trim() : null;

        let matches = fullRange.searchTerms.filter((row) => searchTermMatchesKeyword(row.text, keyword));
        if (adGroupFilter) {
          const inGroup = matches.filter((row) => row.adGroupId === adGroupFilter);
          if (inGroup.length > 0) {
            matches = inGroup;
          } else if (matches.length > 0) {
            notes.push(
              `search term "${keyword}" does not exist in ad group ${adGroupFilter}`,
            );
            matches = [];
          } else {
            notes.push(`search term "${keyword}" not found in account ${ctx.accountId}`);
            matches = [];
          }
        } else if (matches.length === 0) {
          notes.push(`search term "${keyword}" not found in account ${ctx.accountId}`);
        }

        if (matches.length > 0) {
          const exact = matches.find((row) => searchTermMatchesKeyword(row.text, keyword) === 'exact');
          const st = exact ?? matches[0]!;
          const stBrand = isBrandTerm(st.text, meta.brandTerms);
          if (stBrand && !brand) {
            notes.push(`search term "${st.text}" is a protected brand term (${stBrand})`);
          }
          const full = st.metrics;
          const judgedRow = judgedRange.searchTerms.find((row) => row.searchTermId === st.searchTermId);
          const judged = judgedRow?.metrics ?? null;

          const minDays = thresholds.negativeKeyword.minDays;
          if (full.days < minDays) {
            notes.push(
              `search term "${st.text}" has ${full.days} days of data in the full audit window; playbook requires at least ${minDays}`,
            );
          }
          const minClicks = thresholds.negativeKeyword.minClicks;
          if (full.clicks < minClicks) {
            notes.push(
              `search term "${st.text}" has ${full.clicks} clicks in the full audit window; playbook requires at least ${minClicks}`,
            );
          }
          if (judged) {
            if (judged.conversions > 0) {
              notes.push(
                `search term "${st.text}" has ${judged.conversions} conversions in the judged window ${judgedWindow.from}..${judgedWindow.to}; playbook requires zero conversions`,
              );
            }
          } else if (thresholds.negativeKeyword.zeroConversionsInJudgedWindow) {
            notes.push('unable to evaluate judged window for the target search term');
          }

          if (full.conversionValue > 0 && full.conversionValue >= full.cost) {
            notes.push(
              `search term "${st.text}" has conversion value ${full.conversionValue} >= spend ${full.cost} in the full audit window; conversion value >= spend is never cut`,
            );
          }

          if (evidenceWindow) {
            const evidenceRange = await loadRange(evidenceWindow);
            const targetRow =
              evidenceRange.searchTerms.find((row) => row.searchTermId === st.searchTermId) ?? null;
            targetEvidenceMetrics = targetRow?.metrics ?? null;
          }
        }

        // Duplicate negative check runs whether or not the search term was found.
        if (typeof matchType === 'string' && MATCH_TYPES.has(matchType)) {
          const negatives = await ctx.mockAds.getNegatives(ctx.accountId);
          const proposedAdGroup = adGroupFilter;
          const duplicate = negatives.rows.find(
            (neg) =>
              normalizeText(neg.keyword) === normalizeText(keyword) &&
              neg.matchType === matchType &&
              (neg.adGroupId === null || neg.adGroupId === proposedAdGroup),
          );
          if (duplicate) {
            notes.push(
              `duplicate: negative keyword "${duplicate.keyword}" (${duplicate.matchType}) already exists in ${duplicate.adGroupId ? `ad group ${duplicate.adGroupId}` : 'the account'}`,
            );
          }
        }
      }
    }

    if (isPause) {
      const keywordId = typeof target.keywordId === 'string' ? target.keywordId.trim() : '';
      if (!keywordId) {
        notes.push('target.keywordId is required for pause_keyword');
      } else {
        const fullRange = await loadRange(fullWindow);
        const judgedRange = judgedWindow.from <= judgedWindow.to ? await loadRange(judgedWindow) : emptyRange();
        const row = fullRange.keywords.find((k) => k.keywordId === keywordId);
        if (!row) {
          notes.push(`keyword ${keywordId} not found in account ${ctx.accountId}`);
        } else {
          if (target.adGroupId && target.adGroupId !== row.adGroupId) {
            notes.push(
              `keyword ${keywordId} belongs to ad group ${row.adGroupId}, not ${target.adGroupId}`,
            );
          }
          if (row.status === 'paused') {
            notes.push(`keyword ${keywordId} ("${row.text}") is already paused`);
          }
          const brand = isBrandTerm(row.text, meta.brandTerms);
          if (brand) {
            notes.push(
              `keyword "${row.text}" is a protected brand term (${brand}); brand terms are never paused`,
            );
          }

          const full = row.metrics;
          const judgedRow = judgedRange.keywords.find((k) => k.keywordId === keywordId);
          const judged = judgedRow?.metrics ?? null;

          const minDays = thresholds.pauseKeyword.minDays;
          if (full.days < minDays) {
            notes.push(
              `keyword "${row.text}" has ${full.days} days of data in the full audit window; playbook requires at least ${minDays}`,
            );
          }
          const minSpend =
            meta.targetCac * thresholds.pauseKeyword.minSpendTargetCacMultiple;
          if (full.cost + 1e-9 < minSpend) {
            notes.push(
              `keyword "${row.text}" has spend ${full.cost} in the full audit window; playbook requires at least ${minSpend} (${thresholds.pauseKeyword.minSpendTargetCacMultiple}x target CAC ${meta.targetCac})`,
            );
          }
          if (judged) {
            if (judged.conversions > 0) {
              notes.push(
                `keyword "${row.text}" has ${judged.conversions} conversions in the judged window ${judgedWindow.from}..${judgedWindow.to}; playbook requires zero conversions`,
              );
            }
          } else if (thresholds.pauseKeyword.zeroConversionsInJudgedWindow) {
            notes.push('unable to evaluate judged window for the target keyword');
          }
          if (full.conversionValue > 0 && full.conversionValue >= full.cost) {
            notes.push(
              `keyword "${row.text}" has conversion value ${full.conversionValue} >= spend ${full.cost} in the full audit window; conversion value >= spend is never cut`,
            );
          }

          if (evidenceWindow) {
            const evidenceRange = await loadRange(evidenceWindow);
            const targetRow =
              evidenceRange.keywords.find((k) => k.keywordId === keywordId) ?? null;
            targetEvidenceMetrics = targetRow?.metrics ?? null;
          }
        }
      }
    }
  }

  // Evidence checks --------------------------------------------------------
  if (evidenceWindow && evidenceRows.length > 0) {
    const evidenceRange = await loadRange(evidenceWindow);
    let accountSummaryTotals: MetricTotals | null | undefined;
    const getAccountTotals = async (): Promise<MetricTotals | null> => {
      if (accountSummaryTotals !== undefined) return accountSummaryTotals;
      try {
        const summary = await ctx.mockAds.getSummary(ctx.accountId, {
          from: evidenceWindow!.from,
          to: evidenceWindow!.to,
        });
        accountSummaryTotals = summary.totals;
      } catch (error) {
        notes.push(
          `unable to load account summary for evidence window: ${error instanceof Error ? error.message : String(error)}`,
        );
        accountSummaryTotals = null;
      }
      return accountSummaryTotals;
    };

    for (const [index, row] of evidenceRows.entries()) {
      if (!row || typeof row !== 'object') {
        notes.push(`evidence row ${index + 1} is not an object`);
        continue;
      }
      const source = row.source;
      const id = row.id;
      if (typeof source !== 'string' || !EVIDENCE_SOURCES.has(source)) {
        notes.push(`evidence row ${index + 1} has unknown source: ${String(source)}`);
        continue;
      }
      if (typeof id !== 'string' || !id.trim()) {
        notes.push(`evidence row ${index + 1} (${source}) is missing an id`);
        continue;
      }
      if (!row.values || typeof row.values !== 'object' || Array.isArray(row.values)) {
        notes.push(`evidence row ${source}:${id} is missing values`);
        continue;
      }

      let realMetrics: MetricTotals | null = null;
      if (source === 'search_term') {
        const found = evidenceRange.searchTerms.find((r) => r.searchTermId === id);
        if (!found) {
          notes.push(
            `evidence row search_term:${id} does not exist in the account for window ${evidenceWindow.from}..${evidenceWindow.to}`,
          );
          continue;
        }
        realMetrics = found.metrics;
      } else if (source === 'keyword') {
        const found = evidenceRange.keywords.find((r) => r.keywordId === id);
        if (!found) {
          notes.push(
            `evidence row keyword:${id} does not exist in the account for window ${evidenceWindow.from}..${evidenceWindow.to}`,
          );
          continue;
        }
        realMetrics = found.metrics;
      } else {
        if (id !== ctx.accountId) {
          notes.push(`evidence row account:${id} does not match account ${ctx.accountId}`);
          continue;
        }
        realMetrics = await getAccountTotals();
        if (!realMetrics) continue;
      }

      for (const [key, cited] of Object.entries(row.values)) {
        if (!KNOWN_METRIC_KEYS.has(key)) continue;
        const real = realMetricValue(realMetrics, key);
        const problem = checkMetricValue(key, cited, real);
        if (problem) {
          notes.push(
            `evidence row ${source}:${id} for window ${evidenceWindow.from}..${evidenceWindow.to}: ${problem}`,
          );
        }
      }
    }
  }

  // evidence.metrics: re-check known metric keys against the target's data in evidence.window.
  if (
    evidenceWindow &&
    targetEvidenceMetrics &&
    evidence &&
    typeof evidence === 'object' &&
    evidence.metrics &&
    typeof evidence.metrics === 'object' &&
    !Array.isArray(evidence.metrics)
  ) {
    for (const [key, cited] of Object.entries(evidence.metrics)) {
      if (!KNOWN_METRIC_KEYS.has(key)) continue;
      const real = realMetricValue(targetEvidenceMetrics, key);
      const problem = checkMetricValue(key, cited, real);
      if (problem) {
        notes.push(
          `evidence.metrics for window ${evidenceWindow.from}..${evidenceWindow.to}: ${problem}`,
        );
      }
    }
  }

  return { ok: notes.length === 0, notes };
}
