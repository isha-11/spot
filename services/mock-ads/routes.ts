import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { FaultConfig, FaultMode } from '../../lib/mock-ads-client';
import type { ScenarioSpec } from '../../lib/types';
import { FAULT_MODES, HttpError, MockAdsStore } from './store';

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');

const matchTypeSchema = z.enum(['exact', 'phrase', 'broad']);

const dailyMetricSchema = z.object({
  date: dateString,
  impressions: z.number().min(0),
  clicks: z.number().min(0),
  cost: z.number().min(0),
  conversions: z.number().min(0),
  conversionValue: z.number().min(0),
  leadQuality: z.number().min(0).max(1).optional(),
});

const keywordSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  matchType: matchTypeSchema,
  status: z.enum(['enabled', 'paused']),
  metrics: z.array(dailyMetricSchema),
});

const searchTermSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
  keywordId: z.string().min(1),
  metrics: z.array(dailyMetricSchema),
});

const adGroupSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  keywords: z.array(keywordSchema),
  searchTerms: z.array(searchTermSchema),
});

const campaignSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  dailyBudget: z.number().min(0),
  adGroups: z.array(adGroupSchema),
});

const negativeSchema = z.object({
  id: z.string().min(1),
  keyword: z.string().min(1),
  matchType: matchTypeSchema,
  adGroupId: z.string().nullable(),
  createdAt: z.string().min(1),
});

const scenarioSpecSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  seed: z.number(),
  asOf: dateString,
  currency: z.literal('USD'),
  targetCac: z.number().min(0),
  brandTerms: z.array(z.string()),
  campaigns: z.array(campaignSchema),
  negatives: z.array(negativeSchema).optional(),
});

const registerAccountSchema = z.object({
  spec: scenarioSpecSchema,
});

const negativeBodySchema = z.object({
  adGroupId: z.string().min(1).nullish(),
  keyword: z.string().trim().min(1),
  matchType: matchTypeSchema,
});

const negativeBatchBodySchema = z.object({
  items: z.array(negativeBodySchema),
});

const pauseBatchBodySchema = z.object({
  items: z.array(z.object({ keywordId: z.string().min(1) })),
});

const faultConfigSchema = z.object({
  mode: z.enum(FAULT_MODES),
  rate: z.number().min(0).max(1).optional(),
  retryAfterSeconds: z.number().int().min(0).optional(),
  readDelayMs: z.number().int().min(0).optional(),
});

const FAULT_MODE_SET = new Set<string>(FAULT_MODES);

function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.join('.');
      return path ? `${path}: ${issue.message}` : issue.message;
    })
    .join('; ');
}

function parseBody<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new HttpError(400, 'bad_request', formatZodIssues(parsed.error));
  }
  return parsed.data;
}

function routeParam(req: Request, name: string): string {
  const value = req.params[name];
  if (typeof value === 'string' && value.length > 0) return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  throw new HttpError(400, 'bad_request', `missing route parameter ${name}`);
}

function queryString(req: Request, name: string): string | undefined {
  const value = req.query[name];
  if (value === undefined) return undefined;
  if (typeof value === 'string') return value === '' ? undefined : value;
  throw new HttpError(400, 'bad_request', `query parameter ${name} must be a single value`);
}

function parseDateQuery(req: Request, name: string): string | undefined {
  const value = queryString(req, name);
  if (value === undefined) return undefined;
  const parsed = dateString.safeParse(value);
  if (!parsed.success) {
    throw new HttpError(400, 'bad_request', `${name} must be YYYY-MM-DD`);
  }
  return parsed.data;
}

function parseNumberQuery(req: Request, name: string): number | undefined {
  const value = queryString(req, name);
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new HttpError(400, 'bad_request', `${name} must be a non-negative number`);
  }
  return parsed;
}

function bearerToken(req: Request): string | null {
  const header = req.header('authorization');
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || null;
}

function requireIdempotencyKey(req: Request): string {
  const key = req.header('idempotency-key');
  if (!key || !key.trim()) {
    throw new HttpError(400, 'bad_request', 'Idempotency-Key header is required');
  }
  return key.trim();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createApp(store: MockAdsStore): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10mb' }));

  async function applyFault(
    req: Request,
    res: Response,
    accountId: string,
    scope: 'read' | 'write',
    options: { batch?: boolean } = {},
  ): Promise<{ partial: boolean }> {
    const account = store.getAccount(accountId);
    const headerMode = req.header('x-mock-fault');
    let config: FaultConfig;
    if (headerMode !== undefined) {
      if (!FAULT_MODE_SET.has(headerMode)) {
        throw new HttpError(400, 'bad_request', `unknown fault mode: ${headerMode}`);
      }
      config = {
        mode: headerMode as FaultMode,
        rate: 1,
        retryAfterSeconds: account.faults.retryAfterSeconds ?? 1,
        readDelayMs: account.faults.readDelayMs ?? 200,
      };
    } else {
      config = account.faults;
    }
    if (config.mode === 'none') return { partial: false };
    const rate = config.rate ?? 1;
    if (rate <= 0) return { partial: false };
    if (rate < 1 && Math.random() >= rate) return { partial: false };

    if (config.mode === 'delay') {
      if (scope === 'read') {
        await sleep(config.readDelayMs ?? 200);
      }
      return { partial: false };
    }
    if (config.mode === 'partial') {
      return { partial: options.batch === true };
    }
    if (config.mode === '429') {
      res.setHeader('Retry-After', String(config.retryAfterSeconds ?? 1));
      throw new HttpError(429, 'rate_limited', 'rate limit injected by mock ads');
    }
    if (config.mode === '401') {
      const token = bearerToken(req);
      if (token) store.invalidateToken(token);
      throw new HttpError(401, 'unauthorized', 'token invalidated by mock ads');
    }
    throw new HttpError(500, 'internal_error', 'server error injected by mock ads');
  }

  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/v1/auth/token', (_req, res) => {
    res.json(store.issueToken());
  });

  app.use('/v1', (req, res, next) => {
    const token = bearerToken(req);
    if (!token || !store.isTokenValid(token)) {
      res.status(401).json({ error: { code: 'unauthorized', message: 'missing or invalid token' } });
      return;
    }
    next();
  });

  app.get('/v1/accounts/:accountId', async (req, res) => {
    const accountId = routeParam(req, 'accountId');
    store.getAccount(accountId);
    await applyFault(req, res, accountId, 'read');
    res.json(store.getMeta(accountId));
  });

  app.get('/v1/accounts/:accountId/summary', async (req, res) => {
    const accountId = routeParam(req, 'accountId');
    store.getAccount(accountId);
    await applyFault(req, res, accountId, 'read');
    const from = parseDateQuery(req, 'from');
    const to = parseDateQuery(req, 'to');
    res.json(store.getSummary(accountId, from, to));
  });

  app.get('/v1/accounts/:accountId/search-terms', async (req, res) => {
    const accountId = routeParam(req, 'accountId');
    store.getAccount(accountId);
    await applyFault(req, res, accountId, 'read');
    const from = parseDateQuery(req, 'from');
    const to = parseDateQuery(req, 'to');
    const minClicks = parseNumberQuery(req, 'minClicks');
    const minCost = parseNumberQuery(req, 'minCost');
    res.json(store.getSearchTerms(accountId, { from, to, minClicks, minCost }));
  });

  app.get('/v1/accounts/:accountId/keywords', async (req, res) => {
    const accountId = routeParam(req, 'accountId');
    store.getAccount(accountId);
    await applyFault(req, res, accountId, 'read');
    const from = parseDateQuery(req, 'from');
    const to = parseDateQuery(req, 'to');
    res.json(store.getKeywords(accountId, { from, to }));
  });

  app.get('/v1/accounts/:accountId/negatives', async (req, res) => {
    const accountId = routeParam(req, 'accountId');
    store.getAccount(accountId);
    await applyFault(req, res, accountId, 'read');
    res.json(store.getNegatives(accountId));
  });

  app.post('/v1/accounts/:accountId/negative-keywords', async (req, res) => {
    const accountId = routeParam(req, 'accountId');
    store.getAccount(accountId);
    const body = parseBody(negativeBodySchema, req.body);
    const idempotencyKey = requireIdempotencyKey(req);
    await applyFault(req, res, accountId, 'write');
    const result = store.addNegativeKeyword(
      accountId,
      { adGroupId: body.adGroupId ?? undefined, keyword: body.keyword, matchType: body.matchType },
      idempotencyKey,
    );
    res.json(result);
  });

  app.post('/v1/accounts/:accountId/keywords/:keywordId/pause', async (req, res) => {
    const accountId = routeParam(req, 'accountId');
    store.getAccount(accountId);
    const keywordId = routeParam(req, 'keywordId');
    const idempotencyKey = requireIdempotencyKey(req);
    await applyFault(req, res, accountId, 'write');
    res.json(store.pauseKeyword(accountId, keywordId, idempotencyKey));
  });

  app.post('/v1/accounts/:accountId/negative-keywords/batch', async (req, res) => {
    const accountId = routeParam(req, 'accountId');
    store.getAccount(accountId);
    const body = parseBody(negativeBatchBodySchema, req.body);
    const { partial } = await applyFault(req, res, accountId, 'write', { batch: true });
    const results = store.addNegativeKeywordsBatch(
      accountId,
      body.items.map((item) => ({
        adGroupId: item.adGroupId ?? undefined,
        keyword: item.keyword,
        matchType: item.matchType,
      })),
      { partial },
    );
    res.status(207).json({ results });
  });

  app.post('/v1/accounts/:accountId/keywords/pause/batch', async (req, res) => {
    const accountId = routeParam(req, 'accountId');
    store.getAccount(accountId);
    const body = parseBody(pauseBatchBodySchema, req.body);
    const { partial } = await applyFault(req, res, accountId, 'write', { batch: true });
    const results = store.pauseKeywordsBatch(accountId, body.items, { partial });
    res.status(207).json({ results });
  });

  app.post('/v1/_accounts', (req, res) => {
    const body = parseBody(registerAccountSchema, req.body);
    const accountId = store.registerAccount(body.spec as ScenarioSpec);
    res.json({ accountId });
  });

  app.post('/v1/_accounts/:accountId/faults', (req, res) => {
    const accountId = routeParam(req, 'accountId');
    store.getAccount(accountId);
    const body = parseBody(faultConfigSchema, req.body);
    store.setFaults(accountId, body);
    res.json({ ok: true });
  });

  app.delete('/v1/_accounts/:accountId/faults', (req, res) => {
    const accountId = routeParam(req, 'accountId');
    store.getAccount(accountId);
    store.clearFaults(accountId);
    res.json({ ok: true });
  });

  app.post('/v1/_reset', (_req, res) => {
    store.reset();
    res.json({ ok: true });
  });

  app.use((req, res) => {
    res.status(404).json({
      error: { code: 'not_found', message: `no route for ${req.method} ${req.path}` },
    });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message } });
      return;
    }
    const typed = err as { type?: string; status?: number } | null;
    if (typed?.type === 'entity.parse.failed') {
      res.status(400).json({ error: { code: 'bad_request', message: 'invalid JSON body' } });
      return;
    }
    if (typed?.type === 'entity.too.large') {
      res.status(413).json({ error: { code: 'bad_request', message: 'request body too large' } });
      return;
    }
    console.error('[mock-ads] unexpected error', err);
    res.status(500).json({ error: { code: 'internal_error', message: 'unexpected mock-ads error' } });
  });

  return app;
}
