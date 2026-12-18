import { NextResponse } from 'next/server';
import { readEvents } from '../../../../../lib/events';
import { readableTurn } from '../../../../../lib/intent/web';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type RouteContext = { params: Promise<{ id: string }> };

function errorResponse(status: number, code: string, message: string): NextResponse {
  return NextResponse.json({ error: { code, message } }, { status });
}

export async function GET(request: Request, context: RouteContext): Promise<NextResponse> {
  let id: string;
  try {
    id = (await context.params).id;
  } catch {
    return errorResponse(400, 'bad_request', 'missing turn id');
  }
  if (!id) return errorResponse(400, 'bad_request', 'missing turn id');

  const url = new URL(request.url);
  const rawAfterSeq = url.searchParams.get('afterSeq');
  let afterSeq = 0;
  if (rawAfterSeq !== null && rawAfterSeq.trim() !== '') {
    const parsed = Number(rawAfterSeq);
    if (!Number.isInteger(parsed) || parsed < 0) {
      return errorResponse(400, 'bad_request', 'afterSeq must be a non-negative integer');
    }
    afterSeq = parsed;
  }

  try {
    const turn = await readableTurn(request, id);
    if (!turn) {
      return errorResponse(404, 'not_found', `turn ${id} not found`);
    }
    const events = await readEvents(id, afterSeq);
    return NextResponse.json({ events });
  } catch (error) {
    return errorResponse(
      500,
      'internal_error',
      error instanceof Error ? error.message : 'failed to read turn events',
    );
  }
}
