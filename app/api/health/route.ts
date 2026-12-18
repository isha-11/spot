import { NextResponse } from 'next/server';
import { query } from '../../../lib/db';

export const dynamic = 'force-dynamic';

type CheckResult = { ok: boolean; error?: string };

async function checkDatabase(): Promise<CheckResult> {
  try {
    await query('SELECT 1');
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'database check failed' };
  }
}

async function checkMockAds(): Promise<CheckResult> {
  const baseUrl = (process.env.MOCK_ADS_URL ?? 'http://localhost:4100').replace(/\/+$/, '');
  try {
    const response = await fetch(`${baseUrl}/health`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) {
      return { ok: false, error: `mock ads returned ${response.status}` };
    }
    const body = (await response.json()) as { ok?: boolean };
    return body.ok === true ? { ok: true } : { ok: false, error: 'mock ads returned ok:false' };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'mock ads check failed' };
  }
}

export async function GET() {
  const [db, mockAds] = await Promise.all([checkDatabase(), checkMockAds()]);
  const ok = db.ok && mockAds.ok;
  return NextResponse.json(
    {
      ok,
      db: { ok: db.ok, ...(db.error ? { error: db.error } : {}) },
      mockAds: { ok: mockAds.ok, ...(mockAds.error ? { error: mockAds.error } : {}) },
    },
    { status: ok ? 200 : 503 },
  );
}
