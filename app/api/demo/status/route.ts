import { NextResponse } from 'next/server';
import { getDemoStatus } from '../../../../lib/demo';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(): Promise<NextResponse> {
  try {
    return NextResponse.json(await getDemoStatus());
  } catch (error) {
    return NextResponse.json(
      { error: { code: 'internal_error', message: error instanceof Error ? error.message : 'status failed' } },
      { status: 500 },
    );
  }
}
