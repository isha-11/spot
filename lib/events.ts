import type { PoolClient } from 'pg';
import { query, withTransaction } from './db';
import type { TurnEvent } from './types';

type EventRow = {
  id: string | number;
  turn_id: string;
  seq: number;
  type: string;
  payload: Record<string, unknown>;
  created_at: Date | string;
};

export type AppendEventOptions = {
  client?: PoolClient;
  notify?: boolean;
};

function toTurnEvent(row: EventRow): TurnEvent {
  return {
    id: Number(row.id),
    turnId: row.turn_id,
    seq: row.seq,
    type: row.type,
    payload: row.payload ?? {},
    createdAt: new Date(row.created_at).toISOString(),
  };
}

async function notifyTurnEvent(turnId: string, seq: number, type: string): Promise<void> {
  await query('SELECT pg_notify($1, $2)', ['turn_events', JSON.stringify({ turnId, seq, type })]);
}

async function insertEvent(
  client: PoolClient,
  turnId: string,
  type: string,
  payload: Record<string, unknown>,
): Promise<TurnEvent> {
  await client.query('SELECT id FROM turns WHERE id = $1 FOR UPDATE', [turnId]);
  const seqResult = await client.query<{ next_seq: number }>(
    'SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM events WHERE turn_id = $1',
    [turnId],
  );
  const seq = Number(seqResult.rows[0]?.next_seq ?? 1);
  const inserted = await client.query<EventRow>(
    `INSERT INTO events (turn_id, seq, type, payload)
     VALUES ($1, $2, $3, $4::jsonb)
     RETURNING id, turn_id, seq, type, payload, created_at`,
    [turnId, seq, type, JSON.stringify(payload ?? {})],
  );
  return toTurnEvent(inserted.rows[0]!);
}

export async function appendEvent(
  turnId: string,
  type: string,
  payload: Record<string, unknown> = {},
  options: AppendEventOptions = {},
): Promise<TurnEvent> {
  if (options.client) {
    const event = await insertEvent(options.client, turnId, type, payload);
    if (options.notify) {
      await notifyTurnEvent(turnId, event.seq, event.type);
    }
    return event;
  }

  let lastError: unknown;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const event = await withTransaction((client) => insertEvent(client, turnId, type, payload));
      await notifyTurnEvent(turnId, event.seq, event.type);
      return event;
    } catch (error) {
      lastError = error;
      const code = (error as { code?: string } | null)?.code;
      if (code !== '23505' && code !== '40P01') {
        throw error;
      }
    }
  }
  throw lastError;
}

export async function readEvents(turnId: string, afterSeq = 0): Promise<TurnEvent[]> {
  const result = await query<EventRow>(
    `SELECT id, turn_id, seq, type, payload, created_at
     FROM events
     WHERE turn_id = $1 AND seq > $2
     ORDER BY seq ASC`,
    [turnId, afterSeq],
  );
  return result.rows.map(toTurnEvent);
}
