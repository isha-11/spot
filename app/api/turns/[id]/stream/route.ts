import { NextResponse } from 'next/server';
import { Client, type Notification } from 'pg';
import { getDatabaseUrl } from '../../../../../lib/db';
import { readEvents } from '../../../../../lib/events';
import { readableTurn } from '../../../../../lib/intent/web';
import type { TurnEvent } from '../../../../../lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const HEARTBEAT_MS = 15_000;

type RouteContext = { params: Promise<{ id: string }> };

function errorResponse(status: number, code: string, message: string): NextResponse {
  return NextResponse.json({ error: { code, message } }, { status });
}

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  let id: string;
  try {
    id = (await context.params).id;
  } catch {
    return errorResponse(400, 'bad_request', 'missing turn id');
  }
  if (!id) return errorResponse(400, 'bad_request', 'missing turn id');

  const url = new URL(request.url);
  const rawAfterSeq = url.searchParams.get('afterSeq');
  let afterSeqParam: number | null = null;
  if (rawAfterSeq !== null && rawAfterSeq.trim() !== '') {
    const parsed = Number(rawAfterSeq);
    if (!Number.isInteger(parsed) || parsed < 0) {
      return errorResponse(400, 'bad_request', 'afterSeq must be a non-negative integer');
    }
    afterSeqParam = parsed;
  }

  const lastEventIdHeader = request.headers.get('last-event-id');
  let headerCursor: number | null = null;
  if (lastEventIdHeader !== null && lastEventIdHeader.trim() !== '') {
    const parsed = Number(lastEventIdHeader);
    if (Number.isInteger(parsed) && parsed >= 0) headerCursor = parsed;
  }
  const initialCursor = headerCursor ?? afterSeqParam ?? 0;

  try {
    const turn = await readableTurn(request, id);
    if (!turn) {
      return errorResponse(404, 'not_found', `turn ${id} not found`);
    }
  } catch (error) {
    return errorResponse(
      500,
      'internal_error',
      error instanceof Error ? error.message : 'failed to load turn',
    );
  }

  const client = new Client({ connectionString: getDatabaseUrl() });
  try {
    await client.connect();
    await client.query('LISTEN turn_events');
  } catch (error) {
    try {
      await client.end();
    } catch {
    }
    return errorResponse(
      500,
      'stream_unavailable',
      error instanceof Error ? error.message : 'failed to subscribe to turn events',
    );
  }

  const encoder = new TextEncoder();
  let lastSentSeq = initialCursor;
  let closed = false;
  let cleanupDone = false;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;
  let pumping = false;
  let pumpRequested = false;

  const cleanup = () => {
    if (cleanupDone) return;
    cleanupDone = true;
    const wasClosed = closed;
    closed = true;
    if (heartbeat !== null) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
    client.removeListener('notification', onNotification);
    client.removeAllListeners('error');
    request.signal.removeEventListener('abort', onAbort);
    client.end().catch(() => {
    });
    if (!wasClosed && controllerRef) {
      try {
        controllerRef.close();
      } catch {
      }
    }
  };

  const onAbort = () => {
    cleanup();
  };

  const enqueue = (chunk: string): void => {
    if (closed || !controllerRef) return;
    try {
      controllerRef.enqueue(encoder.encode(chunk));
    } catch {
      cleanup();
    }
  };

  const sendEvent = (event: TurnEvent): void => {
    enqueue(`id: ${event.seq}\nevent: turn\ndata: ${JSON.stringify(event)}\n\n`);
  };

  const sendHeartbeat = (): void => {
    enqueue(': ping\n\n');
  };

  const pump = async (): Promise<void> => {
    if (pumping) {
      pumpRequested = true;
      return;
    }
    pumping = true;
    try {
      do {
        pumpRequested = false;
        if (closed) break;
        const events = await readEvents(id, lastSentSeq);
        for (const event of events) {
          if (event.seq <= lastSentSeq) continue;
          lastSentSeq = event.seq;
          sendEvent(event);
        }
      } while (pumpRequested && !closed);
    } catch {
      cleanup();
    } finally {
      pumping = false;
    }
  };

  function onNotification(message: Notification): void {
    if (closed || message.channel !== 'turn_events' || !message.payload) return;
    try {
      const payload = JSON.parse(message.payload) as { turnId?: string; seq?: number };
      if (payload.turnId !== id) return;
      if (typeof payload.seq === 'number' && payload.seq <= lastSentSeq) return;
    } catch {
      return;
    }
    void pump();
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller;
      if (closed) return;
      void pump();
      heartbeat = setInterval(sendHeartbeat, HEARTBEAT_MS);
      const unrefable = heartbeat as unknown as { unref?: () => void };
      unrefable.unref?.();
    },
    cancel() {
      cleanup();
    },
  });

  client.on('notification', onNotification);
  client.on('error', () => {
    cleanup();
  });

  if (request.signal.aborted) {
    cleanup();
  } else {
    request.signal.addEventListener('abort', onAbort, { once: true });
  }

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
