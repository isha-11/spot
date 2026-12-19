import { NextResponse } from 'next/server';
import {
  DEFAULT_STORY,
  VISITOR_COOKIE,
  isDemoStory,
  type DemoStoryId,
  ensureSandbox,
  newVisitorId,
  visitorIdFromRequest,
} from '../../../../lib/demo';
import { MockAdsError } from '../../../../lib/mock-ads-client';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

function isSecure(request: Request): boolean {
  const forwarded = request.headers.get('x-forwarded-proto');
  if (forwarded) return forwarded.split(',')[0]!.trim() === 'https';
  return new URL(request.url).protocol === 'https:';
}

function badRequest(message: string): NextResponse {
  return NextResponse.json({ error: { code: 'bad_request', message } }, { status: 400 });
}

/** Empty body means the default story; anything else must be exactly `{ "story"?: <known story> }`. */
async function parseStory(request: Request): Promise<DemoStoryId | NextResponse> {
  const text = await request.text();
  if (text.trim() === '') return DEFAULT_STORY;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return badRequest('invalid JSON body');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return badRequest('body must be a JSON object');
  }
  const extra = Object.keys(body).filter((key) => key !== 'story');
  if (extra.length > 0) return badRequest(`unknown field: ${extra[0]}`);
  const story = (body as { story?: unknown }).story;
  if (story === undefined) return DEFAULT_STORY;
  if (!isDemoStory(story)) return badRequest('story must be northwind, northpeak or coolbreeze');
  return story;
}

export async function POST(request: Request): Promise<NextResponse> {
  const story = await parseStory(request);
  if (story instanceof NextResponse) return story;
  const existingVisitor = visitorIdFromRequest(request);
  const visitorId = existingVisitor ?? newVisitorId();
  try {
    const sandbox = await ensureSandbox(visitorId, { story });
    const response = NextResponse.json({ accountId: sandbox.accountId, turnId: sandbox.turnId });
    const options = {
      httpOnly: true,
      sameSite: 'lax' as const,
      secure: isSecure(request),
      path: '/',
      maxAge: MAX_AGE_SECONDS,
    };
    response.cookies.set(VISITOR_COOKIE, visitorId, options);
    return response;
  } catch (error) {
    const status = error instanceof MockAdsError ? 502 : 500;
    const code = error instanceof MockAdsError ? 'mock_ads_error' : 'internal_error';
    return NextResponse.json(
      { error: { code, message: error instanceof Error ? error.message : 'failed to create sandbox' } },
      { status },
    );
  }
}
