import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withTransaction, query } from '../../../lib/db';
import { appendEvent } from '../../../lib/events';
import { newTurnId } from '../../../lib/ids';
import { MockAdsClient, MockAdsError } from '../../../lib/mock-ads-client';
import { computeAuditWindows } from '../../../lib/agent/windows';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const auditRequestSchema = z.object({
  accountId: z.string().trim().min(1, 'accountId is required'),
  visitorId: z.string().trim().min(1).optional(),
  agentVersion: z.enum(['v0', 'v1']).optional(),
});

function errorResponse(status: number, code: string, message: string): NextResponse {
  return NextResponse.json({ error: { code, message } }, { status });
}

function formatZodIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.join('.');
      return path ? `${path}: ${issue.message}` : issue.message;
    })
    .join('; ');
}

export async function POST(request: Request): Promise<NextResponse> {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return errorResponse(400, 'bad_request', 'invalid JSON body');
  }

  const parsed = auditRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return errorResponse(400, 'bad_request', formatZodIssues(parsed.error));
  }
  const { accountId, visitorId, agentVersion = 'v1' } = parsed.data;

  const mockAds = new MockAdsClient();
  let meta;
  try {
    meta = await mockAds.getAccount(accountId);
  } catch (error) {
    if (error instanceof MockAdsError) {
      if (error.status === 404) {
        return errorResponse(404, 'account_not_found', `account ${accountId} not found`);
      }
      if (error.status === 400) {
        return errorResponse(400, 'bad_request', error.message);
      }
      return errorResponse(502, 'mock_ads_error', `mock ads error: ${error.message}`);
    }
    return errorResponse(
      502,
      'mock_ads_unavailable',
      error instanceof Error ? error.message : 'mock ads unavailable',
    );
  }

  const windows = computeAuditWindows(meta.asOf);
  const from = windows.from;
  const to = windows.to;

  // Demo block: visitor rate limits (DEMO_AUDITS_PER_HOUR) and daily spend caps
  // (DEMO_DAILY_CAP_USD) will be enforced here before creating a turn.

  const turnId = newTurnId();
  try {
    const event = await withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO turns (id, account_id, visitor_id, agent_version, status)
         VALUES ($1, $2, $3, $4, 'queued')`,
        [turnId, accountId, visitorId ?? null, agentVersion],
      );
      return appendEvent(
        turnId,
        'audit.requested',
        { accountId, from, to, agentVersion },
        { client: tx, notify: false },
      );
    });
    await query('SELECT pg_notify($1, $2)', [
      'turn_events',
      JSON.stringify({ turnId, seq: event.seq, type: event.type }),
    ]);
  } catch (error) {
    return errorResponse(
      500,
      'internal_error',
      error instanceof Error ? error.message : 'failed to create audit turn',
    );
  }

  return NextResponse.json({ turnId }, { status: 201 });
}
