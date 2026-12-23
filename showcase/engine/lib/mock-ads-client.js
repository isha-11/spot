



















































































export class MockAdsError extends Error {
           status        ;
           code        ;
           retryAfterSeconds               ;
           body         ;

  constructor(
    status        ,
    code        ,
    message        ,
    options                                                        = {},
  ) {
    super(message);
    this.name = 'MockAdsError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
    this.body = options.body;
  }
}























function parseRetryAfter(value               )                {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return seconds;
  const dateMs = Date.parse(value);
  if (Number.isFinite(dateMs)) return Math.max(0, (dateMs - Date.now()) / 1000);
  return null;
}

export class MockAdsClient {
          baseUrl        ;
          token        ;
                   fetchImpl              ;
                   timeoutMs        ;

  constructor(options                       = {}) {
    this.baseUrl = (options.baseUrl ?? process.env.MOCK_ADS_URL ?? 'http://localhost:4100').replace(/\/+$/, '');
    this.token = options.token ?? process.env.MOCK_ADS_TOKEN ?? 'dev-mock-token';
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 15000;
  }

  setToken(token        )       {
    this.token = token;
  }

  getToken()         {
    return this.token;
  }

          async request   (
    method        ,
    path        ,
    options                 = {},
  )                                       {
    const url = new URL(`${this.baseUrl}${path}`);
    if (options.query) {
      for (const [key, value] of Object.entries(options.query)) {
        if (value !== undefined) url.searchParams.set(key, String(value));
      }
    }
    const headers                         = { accept: 'application/json' };
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    if (options.auth !== false) headers.authorization = `Bearer ${this.token}`;
    if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;

    const timeoutMs = options.timeoutMs ?? this.timeoutMs;
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = options.signal
      ? AbortSignal.any([options.signal, timeoutSignal])
      : timeoutSignal;

    let response          ;
    let text        ;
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

    let data          = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }

    if (response.status === 401 && options.auth !== false && options.allowRefresh !== false) {
      await this.refreshToken();
      return this.request   (method, path, { ...options, allowRefresh: false });
    }

    if (response.status >= 400) {
      const errorObject = (data                                                          )?.error;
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

    return { status: response.status, data: data      };
  }

  async fetchToken()                                                {
    const { data } = await this.request                                      (
      'POST',
      '/v1/auth/token',
      { auth: false },
    );
    this.token = data.token;
    return data;
  }

          async refreshToken()                {
    await this.fetchToken();
  }

  async health()                        {
    const { data } = await this.request              ('GET', '/health', { auth: false });
    return data;
  }

  async getAccount(accountId        )                       {
    const { data } = await this.request             (
      'GET',
      `/v1/accounts/${encodeURIComponent(accountId)}`,
    );
    return data;
  }

  async getSummary(accountId        , range            = {})                          {
    const { data } = await this.request                (
      'GET',
      `/v1/accounts/${encodeURIComponent(accountId)}/summary`,
      { query: { from: range.from, to: range.to } },
    );
    return data;
  }

  async getSearchTerms(
    accountId        ,
    query                   = {},
  )                                     {
    const { data } = await this.request                           (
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
    accountId        ,
    range            = {},
    control                 = {},
  )                                  {
    const { data } = await this.request                        (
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
    accountId        ,
    control                 = {},
  )                                   {
    const { data } = await this.request                         (
      'GET',
      `/v1/accounts/${encodeURIComponent(accountId)}/negatives`,
      { timeoutMs: control.timeoutMs, signal: control.signal },
    );
    return data;
  }

  async addNegativeKeyword(
    accountId        ,
    input                  ,
    idempotencyKey        ,
  )                         {
    requireIdempotencyKey(idempotencyKey);
    const body                   = {
      keyword: input.keyword,
      matchType: input.matchType,
      ...(input.adGroupId ? { adGroupId: input.adGroupId } : {}),
    };
    const { data } = await this.request               (
      'POST',
      `/v1/accounts/${encodeURIComponent(accountId)}/negative-keywords`,
      { body, idempotencyKey },
    );
    return data;
  }

  async pauseKeyword(
    accountId        ,
    keywordId        ,
    idempotencyKey        ,
  )                         {
    requireIdempotencyKey(idempotencyKey);
    const { data } = await this.request               (
      'POST',
      `/v1/accounts/${encodeURIComponent(accountId)}/keywords/${encodeURIComponent(keywordId)}/pause`,
      { idempotencyKey },
    );
    return data;
  }

  async addNegativeKeywordsBatch(
    accountId        ,
    items                    ,
  )                         {
    const { status, data } = await this.request                                (
      'POST',
      `/v1/accounts/${encodeURIComponent(accountId)}/negative-keywords/batch`,
      { body: { items } },
    );
    return { status, results: data.results };
  }

  async pauseKeywordsBatch(
    accountId        ,
    items                              ,
  )                         {
    const { status, data } = await this.request                                (
      'POST',
      `/v1/accounts/${encodeURIComponent(accountId)}/keywords/pause/batch`,
      { body: { items } },
    );
    return { status, results: data.results };
  }

  async registerAccount(spec              )                                 {
    const { data } = await this.request                       ('POST', '/v1/_accounts', {
      body: { spec },
    });
    return data;
  }

  async setFaults(accountId        , config             )                        {
    const { data } = await this.request              (
      'POST',
      `/v1/_accounts/${encodeURIComponent(accountId)}/faults`,
      { body: config },
    );
    return data;
  }

  async clearFaults(accountId        )                        {
    const { data } = await this.request              (
      'DELETE',
      `/v1/_accounts/${encodeURIComponent(accountId)}/faults`,
    );
    return data;
  }

  async reset()                        {
    const { data } = await this.request              ('POST', '/v1/_reset');
    return data;
  }
}

function requireIdempotencyKey(idempotencyKey        )       {
  if (!idempotencyKey || !idempotencyKey.trim()) {
    throw new Error('idempotencyKey is required for writes');
  }
}
