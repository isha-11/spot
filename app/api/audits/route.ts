import { visitorIdFromRequest } from '../../../lib/demo';
import { AuditRequestSchema, WebError, errorBody, requestAudit } from '../../../lib/intent/web';
import { MockAdsError } from '../../../lib/mock-ads-client';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request): Promise<Response> {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return errorBody(400, 'bad_request', 'invalid JSON body');
  }
  const parsed = AuditRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    const message = parsed.error.issues
      .map((issue) => (issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message))
      .join('; ');
    return errorBody(400, 'bad_request', message);
  }
  try {
    const { turnId } = await requestAudit(visitorIdFromRequest(request), parsed.data);
    return Response.json({ turnId }, { status: 201 });
  } catch (error) {
    if (error instanceof WebError) return errorBody(error.status, error.code, error.message);
    if (error instanceof MockAdsError) return errorBody(502, 'mock_ads_error', `mock ads error: ${error.message}`);
    return errorBody(500, 'internal_error', error instanceof Error ? error.message : 'failed to create audit turn');
  }
}
