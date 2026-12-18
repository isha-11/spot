import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../db/migrate';
import { closeDb, query } from '../lib/db';
import { appendEvent, readEvents } from '../lib/events';
import { newTurnId } from '../lib/ids';
import { dbAvailable, TEST_DATABASE_URL } from './helpers/db';

describe.runIf(dbAvailable)('event log', () => {
  const turnId = newTurnId();

  beforeAll(async () => {
    await runMigrations();
    await query('INSERT INTO turns (id, account_id) VALUES ($1, $2)', [turnId, 'showcase']);
  });

  afterAll(async () => {
    await query('DELETE FROM turns WHERE id = $1', [turnId]);
    await closeDb();
  });

  it('appends and reads events in seq order with afterSeq', async () => {
    const first = await appendEvent(turnId, 'audit.requested', {
      accountId: 'showcase',
      from: '2026-11-17',
      to: '2026-12-16',
    });
    expect(first.turnId).toBe(turnId);
    expect(first.seq).toBe(1);
    expect(first.type).toBe('audit.requested');
    expect(first.payload).toEqual({ accountId: 'showcase', from: '2026-11-17', to: '2026-12-16' });
    expect(first.id).toBeGreaterThan(0);
    expect(Number.isNaN(Date.parse(first.createdAt))).toBe(false);

    const second = await appendEvent(turnId, 'turn.started', { workerId: 'worker-1' });
    expect(second.seq).toBe(2);

    const all = await readEvents(turnId);
    expect(all.map((event) => event.seq)).toEqual([1, 2]);
    expect(all.map((event) => event.type)).toEqual(['audit.requested', 'turn.started']);
    expect(all[1]!.payload).toEqual({ workerId: 'worker-1' });

    const after = await readEvents(turnId, 1);
    expect(after.map((event) => event.seq)).toEqual([2]);

    const none = await readEvents(turnId, 999);
    expect(none).toEqual([]);
  });

  it('notifies turn_events after commit with {turnId, seq, type}', async () => {
    const listener = new Client({ connectionString: TEST_DATABASE_URL });
    await listener.connect();
    try {
      const payloads: Array<{ turnId: string; seq: number; type: string }> = [];
      listener.on('notification', (message) => {
        if (message.channel === 'turn_events' && message.payload) {
          payloads.push(JSON.parse(message.payload) as { turnId: string; seq: number; type: string });
        }
      });
      await listener.query('LISTEN turn_events');

      const event = await appendEvent(turnId, 'tool.call', {
        step: 1,
        name: 'get_account_summary',
        args: { from: '2026-11-17', to: '2026-12-16' },
      });

      const deadline = Date.now() + 2000;
      while (!payloads.some((payload) => payload.seq === event.seq) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }

      const match = payloads.find((payload) => payload.seq === event.seq);
      expect(match).toEqual({ turnId, seq: event.seq, type: 'tool.call' });

      const stored = await readEvents(turnId, event.seq - 1);
      expect(stored).toHaveLength(1);
      expect(stored[0]!.id).toBe(event.id);
    } finally {
      await listener.end();
    }
  });

  it('assigns unique seqs under concurrent appends', async () => {
    const concurrentTurnId = newTurnId();
    await query('INSERT INTO turns (id, account_id) VALUES ($1, $2)', [concurrentTurnId, 'showcase']);
    try {
      const events = await Promise.all(
        Array.from({ length: 10 }, (_, index) =>
          appendEvent(concurrentTurnId, 'tool.call', { step: index }),
        ),
      );
      const seqs = events.map((event) => event.seq).sort((a, b) => a - b);
      expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      const stored = await readEvents(concurrentTurnId);
      expect(stored).toHaveLength(10);
      expect(stored.map((event) => event.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      const steps = stored.map((event) => Number(event.payload.step)).sort((a, b) => a - b);
      expect(steps).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    } finally {
      await query('DELETE FROM turns WHERE id = $1', [concurrentTurnId]);
    }
  });

  it('does not commit the event when the caller transaction rolls back', async () => {
    const rollbackTurnId = newTurnId();
    await query('INSERT INTO turns (id, account_id) VALUES ($1, $2)', [rollbackTurnId, 'showcase']);
    try {
      const { withTransaction } = await import('../lib/db');
      await expect(
        withTransaction(async (tx) => {
          await appendEvent(rollbackTurnId, 'turn.started', { workerId: 'w' }, { client: tx });
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      expect(await readEvents(rollbackTurnId)).toEqual([]);
    } finally {
      await query('DELETE FROM turns WHERE id = $1', [rollbackTurnId]);
    }
  });
});
