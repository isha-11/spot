import { NextResponse } from 'next/server';
import {
  getTurnById,
  getTurnDecisions,
  getTurnLedger,
  getTurnProposals,
} from '../../../../lib/agent/store';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type RouteContext = { params: Promise<{ id: string }> };

function errorResponse(status: number, code: string, message: string): NextResponse {
  return NextResponse.json({ error: { code, message } }, { status });
}

export async function GET(_request: Request, context: RouteContext): Promise<NextResponse> {
  let id: string;
  try {
    id = (await context.params).id;
  } catch {
    return errorResponse(400, 'bad_request', 'missing turn id');
  }
  if (!id) return errorResponse(400, 'bad_request', 'missing turn id');

  try {
    const turn = await getTurnById(id);
    if (!turn) {
      return errorResponse(404, 'not_found', `turn ${id} not found`);
    }
    const [proposals, decisions, ledger] = await Promise.all([
      getTurnProposals(id),
      getTurnDecisions(id),
      getTurnLedger(id),
    ]);
    return NextResponse.json({ turn, proposals, decisions, ledger });
  } catch (error) {
    return errorResponse(
      500,
      'internal_error',
      error instanceof Error ? error.message : 'failed to load turn',
    );
  }
}
