import { errorBody, readableTurn, turnPayload } from '../../../../lib/intent/web';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  let id: string;
  try {
    id = (await context.params).id;
  } catch {
    return errorBody(400, 'bad_request', 'missing turn id');
  }
  if (!id) return errorBody(400, 'bad_request', 'missing turn id');

  try {
    const access = await readableTurn(request, id);
    if (!access) return errorBody(404, 'not_found', `turn ${id} not found`);
    return Response.json(await turnPayload(access));
  } catch (error) {
    return errorBody(500, 'internal_error', error instanceof Error ? error.message : 'failed to load turn');
  }
}
