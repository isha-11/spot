import { errorMessage } from './format';

export type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string };

export function appBaseUrl(): string {
  return process.env.APP_URL ?? `http://localhost:${process.env.PORT ?? 3000}`;
}

export async function serverGet<T>(path: string): Promise<ApiResult<T>> {
  try {
    const res = await fetch(`${appBaseUrl()}${path}`, { cache: 'no-store' });
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, status: res.status, error: errorMessage(body, res.status) };
    if (body === null) return { ok: false, status: res.status, error: 'Empty response body' };
    return { ok: true, data: body as T };
  } catch (e) {
    return { ok: false, status: 0, error: e instanceof Error ? e.message : 'Network error' };
  }
}

export const STATIC_DEMO = process.env.NEXT_PUBLIC_SPOT_STATIC === '1';

async function sandbox<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<ApiResult<T>> {
  try {
    const { pagesRequest } = await import('./pages-sandbox');
    return pagesRequest<T>(method, path, body);
  } catch (e) {
    return { ok: false, status: 0, error: e instanceof Error ? e.message : 'Sandbox error' };
  }
}

export async function clientPost<T>(path: string, body?: unknown): Promise<ApiResult<T>> {
  if (STATIC_DEMO) return sandbox<T>('POST', path, body);
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json: unknown = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, status: res.status, error: errorMessage(json, res.status) };
    return { ok: true, data: json as T };
  } catch (e) {
    return { ok: false, status: 0, error: e instanceof Error ? e.message : 'Network error' };
  }
}

export async function clientGet<T>(path: string): Promise<ApiResult<T>> {
  if (STATIC_DEMO) return sandbox<T>('GET', path);
  try {
    const res = await fetch(path, { cache: 'no-store' });
    const json: unknown = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, status: res.status, error: errorMessage(json, res.status) };
    return { ok: true, data: json as T };
  } catch (e) {
    return { ok: false, status: 0, error: e instanceof Error ? e.message : 'Network error' };
  }
}
