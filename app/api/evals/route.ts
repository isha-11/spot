import { query } from '../../../lib/db';
import { mapEvalRow, type EvalRow } from '../../../eval/rows';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const suite = url.searchParams.get('suite');
  const rawLimit = Number(url.searchParams.get('limit') ?? 1000);
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 5000) : 1000;
  if (suite !== null && suite !== 'dev' && suite !== 'heldout') {
    return Response.json({ error: { code: 'bad_request', message: 'suite must be dev or heldout' } }, { status: 400 });
  }
  try {
    const result = suite
      ? await query<EvalRow>('SELECT * FROM eval_runs WHERE suite = $1 ORDER BY created_at DESC, id DESC LIMIT $2', [suite, limit])
      : await query<EvalRow>('SELECT * FROM eval_runs ORDER BY created_at DESC, id DESC LIMIT $1', [limit]);
    return Response.json({ runs: result.rows.map(mapEvalRow) });
  } catch (error) {
    return Response.json(
      { error: { code: 'internal_error', message: error instanceof Error ? error.message : 'failed to read eval runs' } },
      { status: 500 },
    );
  }
}
