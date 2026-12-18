import { SHOWCASE_ACCOUNT_ID, SHOWCASE_TURN_ID } from '../../../lib/demo';
import { getTurnById } from '../../../lib/agent/store';
import { errorBody, turnPayload } from '../../../lib/intent/web';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Public and strictly read-only: never seeds, registers or writes anything. */
export async function GET(): Promise<Response> {
  try {
    const turn = await getTurnById(SHOWCASE_TURN_ID);
    if (!turn) return errorBody(404, 'not_found', 'showcase is not seeded; run npm run seed');
    return Response.json({ accountId: SHOWCASE_ACCOUNT_ID, ...(await turnPayload({ turn, readOnly: true })) });
  } catch (error) {
    return errorBody(500, 'internal_error', error instanceof Error ? error.message : 'failed to load showcase');
  }
}
