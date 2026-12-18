import { randomBytes, randomUUID } from 'node:crypto';
import { addDays, showcaseScenario } from '../../lib/scenarios';
import type {
  AccountMeta,
  AccountSummary,
  DailyMetric,
  MetricTotals,
  NegativeKeyword,
  ScenarioSpec,
} from '../../lib/types';
import type {
  AddNegativeInput,
  BatchItemResult,
  FaultConfig,
  FaultMode,
  KeywordRow,
  NegativeRow,
  SearchTermRow,
  WriteResponse,
} from '../../lib/mock-ads-client';

export const FAULT_MODES = ['none', '429', '401', '500', 'partial', 'delay'] as const;
export const TOKEN_TTL_MS = 5 * 60 * 1000;
export const DEFAULT_AUDIT_WINDOW_DAYS = 30;

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

export type AccountState = {
  spec: ScenarioSpec;
  negatives: NegativeKeyword[];
  faults: FaultConfig;
  idempotency: Map<string, WriteResponse>;
  changeSeq: number;
};

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function round6(value: number): number {
  return Math.round((value + Number.EPSILON) * 1e6) / 1e6;
}

function round4(value: number): number {
  return Math.round((value + Number.EPSILON) * 1e4) / 1e4;
}

function normalizeKeyword(keyword: string): string {
  return keyword.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function filterMetrics(metrics: DailyMetric[], from: string, to: string): DailyMetric[] {
  return metrics.filter((metric) => metric.date >= from && metric.date <= to);
}

export function aggregateMetrics(metrics: DailyMetric[]): MetricTotals {
  let impressions = 0;
  let clicks = 0;
  let cost = 0;
  let conversions = 0;
  let conversionValue = 0;
  let qualityWeighted = 0;
  let qualityClicks = 0;
  const dates = new Set<string>();

  for (const metric of metrics) {
    impressions += metric.impressions;
    clicks += metric.clicks;
    cost += metric.cost;
    conversions += metric.conversions;
    conversionValue += metric.conversionValue;
    dates.add(metric.date);
    if (typeof metric.leadQuality === 'number') {
      qualityWeighted += metric.leadQuality * metric.clicks;
      qualityClicks += metric.clicks;
    }
  }

  cost = round2(cost);
  conversionValue = round2(conversionValue);

  return {
    impressions,
    clicks,
    cost,
    conversions,
    conversionValue,
    ctr: impressions > 0 ? round6(clicks / impressions) : 0,
    cpa: conversions > 0 ? round6(cost / conversions) : null,
    roas: cost > 0 ? round6(conversionValue / cost) : null,
    days: dates.size,
    leadQuality: qualityClicks > 0 ? round4(qualityWeighted / qualityClicks) : null,
  };
}

function toStoredNegative(negative: NegativeKeyword, fallbackCreatedAt: string): NegativeKeyword {
  return {
    id: negative.id,
    keyword: negative.keyword,
    matchType: negative.matchType,
    adGroupId: negative.adGroupId ?? null,
    createdAt: negative.createdAt || fallbackCreatedAt,
  };
}

function toBatchError(error: unknown): { code: string; message: string } {
  if (error instanceof HttpError) {
    return { code: error.code, message: error.message };
  }
  return {
    code: 'internal_error',
    message: error instanceof Error ? error.message : 'unexpected error',
  };
}

export type MockAdsStoreOptions = {
  staticToken?: string;
  now?: () => number;
  showcase?: ScenarioSpec;
};

export class MockAdsStore {
  private readonly staticToken: string;
  private readonly now: () => number;
  private readonly showcaseSpec: ScenarioSpec;
  private readonly accounts = new Map<string, AccountState>();
  private readonly issuedTokens = new Map<string, number>();

  constructor(options: MockAdsStoreOptions = {}) {
    this.staticToken = options.staticToken ?? 'dev-mock-token';
    this.now = options.now ?? (() => Date.now());
    this.showcaseSpec = options.showcase ?? showcaseScenario();
    this.reset();
  }

  reset(): void {
    this.accounts.clear();
    this.issuedTokens.clear();
    this.install(this.showcaseSpec);
  }

  private install(spec: ScenarioSpec): void {
    const cloned = structuredClone(spec);
    const fallbackCreatedAt = new Date(this.now()).toISOString();
    const account: AccountState = {
      spec: cloned,
      negatives: (cloned.negatives ?? []).map((negative) =>
        toStoredNegative(negative, fallbackCreatedAt),
      ),
      faults: { mode: 'none' },
      idempotency: new Map(),
      changeSeq: 0,
    };
    this.accounts.set(cloned.id, account);
  }

  registerAccount(spec: ScenarioSpec): string {
    if (this.accounts.has(spec.id)) {
      throw new HttpError(409, 'conflict', `account ${spec.id} already exists`);
    }
    this.install(spec);
    return spec.id;
  }

  getAccount(accountId: string): AccountState {
    const account = this.accounts.get(accountId);
    if (!account) {
      throw new HttpError(404, 'not_found', `account ${accountId} not found`);
    }
    return account;
  }

  getMeta(accountId: string): AccountMeta {
    const { spec } = this.getAccount(accountId);
    return {
      accountId: spec.id,
      name: spec.name,
      currency: spec.currency,
      targetCac: spec.targetCac,
      asOf: spec.asOf,
      brandTerms: [...spec.brandTerms],
    };
  }

  resolveWindow(account: AccountState, from?: string, to?: string): { from: string; to: string } {
    return {
      from: from ?? addDays(account.spec.asOf, -(DEFAULT_AUDIT_WINDOW_DAYS - 1)),
      to: to ?? account.spec.asOf,
    };
  }

  getSummary(accountId: string, from?: string, to?: string): AccountSummary {
    const account = this.getAccount(accountId);
    const window = this.resolveWindow(account, from, to);
    const { spec } = account;

    const campaigns = spec.campaigns.map((campaign) => {
      const adGroups = campaign.adGroups.map((adGroup) => {
        const keywordMetrics = adGroup.keywords.flatMap((keyword) =>
          filterMetrics(keyword.metrics, window.from, window.to),
        );
        return {
          adGroupId: adGroup.id,
          name: adGroup.name,
          totals: aggregateMetrics(keywordMetrics),
        };
      });
      const campaignMetrics = campaign.adGroups.flatMap((adGroup) =>
        adGroup.keywords.flatMap((keyword) => filterMetrics(keyword.metrics, window.from, window.to)),
      );
      return {
        campaignId: campaign.id,
        name: campaign.name,
        totals: aggregateMetrics(campaignMetrics),
        adGroups,
      };
    });

    const allMetrics = spec.campaigns.flatMap((campaign) =>
      campaign.adGroups.flatMap((adGroup) =>
        adGroup.keywords.flatMap((keyword) => filterMetrics(keyword.metrics, window.from, window.to)),
      ),
    );

    return {
      accountId: spec.id,
      name: spec.name,
      currency: spec.currency,
      targetCac: spec.targetCac,
      window,
      totals: aggregateMetrics(allMetrics),
      campaigns,
    };
  }

  private keywordTexts(account: AccountState): Map<string, string> {
    const texts = new Map<string, string>();
    for (const campaign of account.spec.campaigns) {
      for (const adGroup of campaign.adGroups) {
        for (const keyword of adGroup.keywords) {
          texts.set(keyword.id, keyword.text);
        }
      }
    }
    return texts;
  }

  getSearchTerms(
    accountId: string,
    query: { from?: string; to?: string; minClicks?: number; minCost?: number } = {},
  ): { rows: SearchTermRow[] } {
    const account = this.getAccount(accountId);
    const window = this.resolveWindow(account, query.from, query.to);
    const minClicks = query.minClicks ?? 0;
    const minCost = query.minCost ?? 0;
    const keywordTexts = this.keywordTexts(account);
    const rows: SearchTermRow[] = [];

    for (const campaign of account.spec.campaigns) {
      for (const adGroup of campaign.adGroups) {
        for (const searchTerm of adGroup.searchTerms) {
          const totals = aggregateMetrics(
            filterMetrics(searchTerm.metrics, window.from, window.to),
          );
          if (totals.clicks < minClicks || totals.cost < minCost) continue;
          rows.push({
            searchTermId: searchTerm.id,
            text: searchTerm.text,
            keywordId: searchTerm.keywordId,
            keywordText: keywordTexts.get(searchTerm.keywordId) ?? '',
            adGroupId: adGroup.id,
            adGroupName: adGroup.name,
            campaignId: campaign.id,
            campaignName: campaign.name,
            metrics: totals,
          });
        }
      }
    }

    return { rows };
  }

  getKeywords(
    accountId: string,
    query: { from?: string; to?: string } = {},
  ): { rows: KeywordRow[] } {
    const account = this.getAccount(accountId);
    const window = this.resolveWindow(account, query.from, query.to);
    const rows: KeywordRow[] = [];

    for (const campaign of account.spec.campaigns) {
      for (const adGroup of campaign.adGroups) {
        for (const keyword of adGroup.keywords) {
          rows.push({
            keywordId: keyword.id,
            text: keyword.text,
            matchType: keyword.matchType,
            status: keyword.status,
            adGroupId: adGroup.id,
            adGroupName: adGroup.name,
            campaignId: campaign.id,
            campaignName: campaign.name,
            metrics: aggregateMetrics(filterMetrics(keyword.metrics, window.from, window.to)),
          });
        }
      }
    }

    return { rows };
  }

  getNegatives(accountId: string): { rows: NegativeRow[] } {
    const account = this.getAccount(accountId);
    return {
      rows: account.negatives.map((negative) => ({
        id: negative.id,
        keyword: negative.keyword,
        matchType: negative.matchType,
        adGroupId: negative.adGroupId,
        createdAt: negative.createdAt,
      })),
    };
  }

  private nextChangeId(account: AccountState): string {
    account.changeSeq += 1;
    return `chg_${account.changeSeq}`;
  }

  private findAdGroup(account: AccountState, adGroupId: string): boolean {
    return account.spec.campaigns.some((campaign) =>
      campaign.adGroups.some((adGroup) => adGroup.id === adGroupId),
    );
  }

  private applyAddNegative(account: AccountState, input: AddNegativeInput): WriteResponse {
    const keyword = input.keyword.trim();
    const adGroupId = input.adGroupId ?? null;
    if (adGroupId !== null && !this.findAdGroup(account, adGroupId)) {
      throw new HttpError(404, 'not_found', `ad group ${adGroupId} not found`);
    }
    const duplicate = account.negatives.some(
      (negative) =>
        negative.adGroupId === adGroupId &&
        negative.matchType === input.matchType &&
        normalizeKeyword(negative.keyword) === normalizeKeyword(keyword),
    );
    if (duplicate) {
      throw new HttpError(
        409,
        'conflict',
        `negative keyword "${keyword}" (${input.matchType}) already exists`,
      );
    }
    const changeId = this.nextChangeId(account);
    const createdAt = new Date(this.now()).toISOString();
    const negative: NegativeKeyword = {
      id: `neg_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
      keyword,
      matchType: input.matchType,
      adGroupId,
      createdAt,
    };
    account.negatives.push(negative);
    return {
      changeId,
      status: 'applied',
      requested: {
        accountId: account.spec.id,
        adGroupId,
        keyword,
        matchType: input.matchType,
      },
      confirmed: {
        id: negative.id,
        keyword: negative.keyword,
        matchType: negative.matchType,
        adGroupId: negative.adGroupId,
        createdAt: negative.createdAt,
      },
    };
  }

  private applyPauseKeyword(account: AccountState, keywordId: string): WriteResponse {
    let found: { keyword: ScenarioSpec['campaigns'][number]['adGroups'][number]['keywords'][number]; adGroupId: string; campaignId: string } | null = null;
    for (const campaign of account.spec.campaigns) {
      for (const adGroup of campaign.adGroups) {
        for (const keyword of adGroup.keywords) {
          if (keyword.id === keywordId) {
            found = { keyword, adGroupId: adGroup.id, campaignId: campaign.id };
          }
        }
      }
    }
    if (!found) {
      throw new HttpError(404, 'not_found', `keyword ${keywordId} not found`);
    }
    const changeId = this.nextChangeId(account);
    found.keyword.status = 'paused';
    return {
      changeId,
      status: 'applied',
      requested: {
        accountId: account.spec.id,
        keywordId,
        status: 'paused',
      },
      confirmed: {
        keywordId,
        text: found.keyword.text,
        matchType: found.keyword.matchType,
        status: 'paused',
        adGroupId: found.adGroupId,
        campaignId: found.campaignId,
      },
    };
  }

  addNegativeKeyword(
    accountId: string,
    input: AddNegativeInput,
    idempotencyKey: string,
  ): WriteResponse {
    const account = this.getAccount(accountId);
    const stored = account.idempotency.get(idempotencyKey);
    if (stored) return structuredClone(stored);
    const result = this.applyAddNegative(account, input);
    account.idempotency.set(idempotencyKey, result);
    return structuredClone(result);
  }

  pauseKeyword(accountId: string, keywordId: string, idempotencyKey: string): WriteResponse {
    const account = this.getAccount(accountId);
    const stored = account.idempotency.get(idempotencyKey);
    if (stored) return structuredClone(stored);
    const result = this.applyPauseKeyword(account, keywordId);
    account.idempotency.set(idempotencyKey, result);
    return structuredClone(result);
  }

  addNegativeKeywordsBatch(
    accountId: string,
    items: AddNegativeInput[],
    options: { partial?: boolean } = {},
  ): BatchItemResult[] {
    const account = this.getAccount(accountId);
    const results: BatchItemResult[] = [];
    items.forEach((item, index) => {
      if (options.partial && index > 0) {
        results.push({
          ok: false,
          error: { code: 'internal_error', message: 'injected partial failure' },
        });
        return;
      }
      try {
        const result = this.applyAddNegative(account, item);
        results.push({ ok: true, changeId: result.changeId });
      } catch (error) {
        results.push({ ok: false, error: toBatchError(error) });
      }
    });
    return results;
  }

  pauseKeywordsBatch(
    accountId: string,
    items: Array<{ keywordId: string }>,
    options: { partial?: boolean } = {},
  ): BatchItemResult[] {
    const account = this.getAccount(accountId);
    const results: BatchItemResult[] = [];
    items.forEach((item, index) => {
      if (options.partial && index > 0) {
        results.push({
          ok: false,
          error: { code: 'internal_error', message: 'injected partial failure' },
        });
        return;
      }
      try {
        const result = this.applyPauseKeyword(account, item.keywordId);
        results.push({ ok: true, changeId: result.changeId });
      } catch (error) {
        results.push({ ok: false, error: toBatchError(error) });
      }
    });
    return results;
  }

  setFaults(accountId: string, config: FaultConfig): void {
    const account = this.getAccount(accountId);
    account.faults = {
      mode: config.mode,
      rate: config.rate ?? 1,
      retryAfterSeconds: config.retryAfterSeconds ?? 1,
      readDelayMs: config.readDelayMs ?? 200,
    };
  }

  clearFaults(accountId: string): void {
    const account = this.getAccount(accountId);
    account.faults = { mode: 'none' };
  }

  issueToken(): { token: string; expiresAt: string } {
    const token = `mkt_${randomBytes(24).toString('hex')}`;
    const expiresAtMs = this.now() + TOKEN_TTL_MS;
    this.issuedTokens.set(token, expiresAtMs);
    return { token, expiresAt: new Date(expiresAtMs).toISOString() };
  }

  isTokenValid(token: string): boolean {
    if (token === this.staticToken) return true;
    const expiresAt = this.issuedTokens.get(token);
    if (expiresAt === undefined) return false;
    if (expiresAt <= this.now()) {
      this.issuedTokens.delete(token);
      return false;
    }
    return true;
  }

  invalidateToken(token: string): void {
    if (this.issuedTokens.has(token)) {
      this.issuedTokens.delete(token);
    }
  }
}

export type { FaultConfig, FaultMode };
