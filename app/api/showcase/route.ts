import { NextResponse } from 'next/server';
import {
  getTurnById,
  getTurnDecisions,
  getTurnLedger,
  getTurnProposals,
} from '../../../lib/agent/store';
import { SHOWCASE_ACCOUNT_ID, SHOWCASE_TURN_ID } from '../../../lib/demo';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(): Promise<NextResponse> {
  try {
    const turn = await getTurnById(SHOWCASE_TURN_ID);
    if (!turn) {
      return NextResponse.json(
        { error: { code: 'not_found', message: 'showcase is not seeded; run npm run seed' } },
        { status: 404 },
      );
    }
    const [proposals, decisions, ledger] = await Promise.all([
      getTurnProposals(SHOWCASE_TURN_ID),
      getTurnDecisions(SHOWCASE_TURN_ID),
      getTurnLedger(SHOWCASE_TURN_ID),
    ]);
    return NextResponse.json({ accountId: SHOWCASE_ACCOUNT_ID, turn, proposals, decisions, ledger });
  } catch (error) {
    return NextResponse.json(
      { error: { code: 'internal_error', message: error instanceof Error ? error.message : 'failed to load showcase' } },
      { status: 500 },
    );
  }
}
