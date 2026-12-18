import type { AccountMeta, AccountSummary, MetricTotals, ScenarioSpec } from './types';

export type MatchType = 'exact' | 'phrase' | 'broad';
export type FaultMode = 'none' | '429' | '401' | '500' | 'partial' | 'delay';
export type FaultConfig = {
  mode: FaultMode;
  rate?: number;
  retryAfterSeconds?: number;
  readDelayMs?: number;
};

export type SearchTermRow = {
  searchTermId: string;
  text: string;
  keywordId: string;
  keywordText: string;
  adGroupId: string;
  adGroupName: string;
  campaignId: string;
  campaignName: string;
  metrics: MetricTotals;
};

export type KeywordRow = {
  keywordId: string;
  text: string;
  matchType: MatchType;
  status: 'enabled' | 'paused';
  adGroupId: string;
  adGroupName: string;
  campaignId: string;
  campaignName: string;
  metrics: MetricTotals;
};

export type NegativeRow = {
  id: string;
  keyword: string;
  matchType: MatchType;
  adGroupId: string | null;
  createdAt: string;
};

export type WriteResponse = {
  changeId: string;
  status: 'applied';
  requested: Record<string, unknown>;
  confirmed: Record<string, unknown>;
};

export type BatchError = {
  code: string;
  message: string;
};

export type BatchItemResult = {
  ok: boolean;
  changeId?: string;
  error?: BatchError;
};

export type BatchResponse = {
  status: number;
  results: BatchItemResult[];
};

export type AddNegativeInput = {
  adGroupId?: string | null;
  keyword: string;
  matchType: MatchType;
};

export type DateRange = {
  from?: string;
  to?: string;
};

export type SearchTermsQuery = {
  from?: string;
  to?: string;
  minClicks?: number;
  minCost?: number;
};

export class MockAdsError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSeconds: number | null;
  readonly body: unknown;

  constructor(
    status: number,
    code: string,
    message: string,
    options: { retryAfterSeconds?: number | null; body?: unknown } = {},
  ) {
    super(message);
    this.name = 'MockAdsError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
    this.body = options.body;
  }
}

export type MockAdsClientOptions = {
  baseUrl?: string;
  token?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export type RequestControl = {
  timeoutMs?: number;
  signal?: AbortSignal;
};

type RequestOptions = {
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  idempotencyKey?: string;
  auth?: boolean;
  allowRefresh?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
};

function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return seconds;
  const dateMs = Date.parse(value);
  if (Number.isFinite(dateMs)) return Math.max(0, (dateMs - Date.now()) / 1000);
  return null;
}

export class MockAdsClient {
  private baseUrl: string;
  private token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: MockAdsClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? process.env.MOCK_ADS_URL ?? 'http://localhost:4100').replace(/\/+$/, '');
    this.token = options.token ?? process.env.MOCK_ADS_TOKEN ?? 'dev-mock-token';
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 15000;
  }

  setToken(token: string): void {
    this.token = token;
  }

  getToken(): string {
    return this.token;
  }

  private async request<T>(
    method: string,
    path: string,
    options: RequestOptions = {},
  ): Promise<{ status: number; data: T }> {
    const url = new URL(`${this.baseUrl}${path}`);
    if (options.query) {
      for (const [key, value] of Object.entries(options.query)) {
        if (value !== undefined) url.searchParams.set(key, String(value));
      }
    }
    const headers: Record<string, string> = { accept: 'application/json' };
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    if (options.auth !== false) headers.authorization = `Bearer ${this.token}`;
    if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;

    const timeoutMs = options.timeoutMs ?? this.timeoutMs;
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = options.signal
      ? AbortSignal.any([options.signal, timeoutSignal])
      : timeoutSignal;

    let response: Response;
    let text: string;
    try {
      response = await this.fetchImpl(url, {
        method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal,
      });
      text = await response.text();
    } catch (error) {
      const externalAborted = options.signal?.aborted ?? false;
      const timedOut = timeoutSignal.aborted && !externalAborted;
      const code = timedOut ? 'timeout' : externalAborted ? 'aborted' : 'network_error';
      throw new MockAdsError(
        0,
        code,
        error instanceof Error ? error.message : 'request failed',
      );
    }

    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }

    if (response.status === 401 && options.auth !== false && options.allowRefresh !== false) {
      await this.refreshToken();
      return this.request<T>(method, path, { ...options, allowRefresh: false });
    }

    if (response.status >= 400) {
      const errorObject = (data as { error?: { code?: string; message?: string } } | null)?.error;
      throw new MockAdsError(
        response.status,
        errorObject?.code ?? 'http_error',
        errorObject?.message ?? `request failed with status ${response.status}`,
        {
          retryAfterSeconds: parseRetryAfter(response.headers.get('retry-after')),
          body: data,
        },
      );
    }

    return { status: response.status, data: data as T };
  }

  async fetchToken(): Promise<{ token: string; expiresAt: string }> {
    const { data } = await this.request<{ token: string; expiresAt: string }>(
      'POST',
      '/v1/auth/token',
      { auth: false },
    );
    this.token = data.token;
    return data;
  }

  private async refreshToken(): Promise<void> {
    await this.fetchToken();
  }

  async health(): Promise<{ ok: true }> {
    const { data } = await this.request<{ ok: true }>('GET', '/health', { auth: false });
    return data;
  }

  async getAccount(accountId: string): Promise<AccountMeta> {
    const { data } = await this.request<AccountMeta>(
      'GET',
      `/v1/accounts/${encodeURIComponent(accountId)}`,
    );
    return data;
  }

  async getSummary(accountId: string, range: DateRange = {}): Promise<AccountSummary> {
    const { data } = await this.request<AccountSummary>(
      'GET',
      `/v1/accounts/${encodeURIComponent(accountId)}/summary`,
      { query: { from: range.from, to: range.to } },
    );
    return data;
  }

  async getSearchTerms(
    accountId: string,
    query: SearchTermsQuery = {},
  ): Promise<{ rows: SearchTermRow[] }> {
    const { data } = await this.request<{ rows: SearchTermRow[] }>(
      'GET',
      `/v1/accounts/${encodeURIComponent(accountId)}/search-terms`,
      {
        query: {
          from: query.from,
          to: query.to,
          minClicks: query.minClicks,
          minCost: query.minCost,
        },
      },
    );
    return data;
  }

  async getKeywords(
    accountId: string,
    range: DateRange = {},
    control: RequestControl = {},
  ): Promise<{ rows: KeywordRow[] }> {
    const { data } = await this.request<{ rows: KeywordRow[] }>(
      'GET',
      `/v1/accounts/${encodeURIComponent(accountId)}/keywords`,
      {
        query: { from: range.from, to: range.to },
        timeoutMs: control.timeoutMs,
        signal: control.signal,
      },
    );
    return data;
  }

  async getNegatives(
    accountId: string,
    control: RequestControl = {},
  ): Promise<{ rows: NegativeRow[] }> {
    const { data } = await this.request<{ rows: NegativeRow[] }>(
      'GET',
      `/v1/accounts/${encodeURIComponent(accountId)}/negatives`,
      { timeoutMs: control.timeoutMs, signal: control.signal },
    );
    return data;
  }

  async addNegativeKeyword(
    accountId: string,
    input: AddNegativeInput,
    idempotencyKey: string,
  ): Promise<WriteResponse> {
    requireIdempotencyKey(idempotencyKey);
    const body: AddNegativeInput = {
      keyword: input.keyword,
      matchType: input.matchType,
      ...(input.adGroupId ? { adGroupId: input.adGroupId } : {}),
    };
    const { data } = await this.request<WriteResponse>(
      'POST',
      `/v1/accounts/${encodeURIComponent(accountId)}/negative-keywords`,
      { body, idempotencyKey },
    );
    return data;
  }

  async pauseKeyword(
    accountId: string,
    keywordId: string,
    idempotencyKey: string,
  ): Promise<WriteResponse> {
    requireIdempotencyKey(idempotencyKey);
    const { data } = await this.request<WriteResponse>(
      'POST',
      `/v1/accounts/${encodeURIComponent(accountId)}/keywords/${encodeURIComponent(keywordId)}/pause`,
      { idempotencyKey },
    );
    return data;
  }

  async addNegativeKeywordsBatch(
    accountId: string,
    items: AddNegativeInput[],
  ): Promise<BatchResponse> {
    const { status, data } = await this.request<{ results: BatchItemResult[] }>(
      'POST',
      `/v1/accounts/${encodeURIComponent(accountId)}/negative-keywords/batch`,
      { body: { items } },
    );
    return { status, results: data.results };
  }

  async pauseKeywordsBatch(
    accountId: string,
    items: Array<{ keywordId: string }>,
  ): Promise<BatchResponse> {
    const { status, data } = await this.request<{ results: BatchItemResult[] }>(
      'POST',
      `/v1/accounts/${encodeURIComponent(accountId)}/keywords/pause/batch`,
      { body: { items } },
    );
    return { status, results: data.results };
  }

  async registerAccount(spec: ScenarioSpec): Promise<{ accountId: string }> {
    const { data } = await this.request<{ accountId: string }>('POST', '/v1/_accounts', {
      body: { spec },
    });
    return data;
  }

  async setFaults(accountId: string, config: FaultConfig): Promise<{ ok: true }> {
    const { data } = await this.request<{ ok: true }>(
      'POST',
      `/v1/_accounts/${encodeURIComponent(accountId)}/faults`,
      { body: config },
    );
    return data;
  }

  async clearFaults(accountId: string): Promise<{ ok: true }> {
    const { data } = await this.request<{ ok: true }>(
      'DELETE',
      `/v1/_accounts/${encodeURIComponent(accountId)}/faults`,
    );
    return data;
  }

  async reset(): Promise<{ ok: true }> {
    const { data } = await this.request<{ ok: true }>('POST', '/v1/_reset');
    return data;
  }
}

function requireIdempotencyKey(idempotencyKey: string): void {
  if (!idempotencyKey || !idempotencyKey.trim()) {
    throw new Error('idempotencyKey is required for writes');
  }
}
