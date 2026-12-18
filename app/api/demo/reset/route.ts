import { NextResponse } from 'next/server';
import { resetDemo, resetSecretMatches } from '../../../../lib/demo';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request): Promise<NextResponse> {
  if (!resetSecretMatches(request.headers.get('x-reset-secret'))) {
    return NextResponse.json(
      { error: { code: 'unauthorized', message: 'missing or invalid x-reset-secret' } },
      { status: 401 },
    );
  }
  try {
    const result = await resetDemo();
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return NextResponse.json(
      { error: { code: 'internal_error', message: error instanceof Error ? error.message : 'reset failed' } },
      { status: 500 },
    );
  }
}
