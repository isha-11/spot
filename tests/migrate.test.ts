import { Client } from 'pg';
import { describe, expect, it } from 'vitest';
import { runMigrations } from '../db/migrate';
import { dbAvailable, TEST_DATABASE_URL, withDatabase } from './helpers/db';

describe.runIf(dbAvailable)('migrations', () => {
  it('applies migrations idempotently and --reset rebuilds the schema', async () => {
    const adminUrl = withDatabase(TEST_DATABASE_URL, 'postgres');
    const dbName = `spot_migrate_test_${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`;
    const testUrl = withDatabase(TEST_DATABASE_URL, dbName);
    const admin = new Client({ connectionString: adminUrl });
    await admin.connect();
    const pool = new Client({ connectionString: testUrl });
    pool.on('error', () => undefined);
    let poolConnected = false;

    try {
      await admin.query(`CREATE DATABASE ${dbName}`);

      const first = await runMigrations({ databaseUrl: testUrl });
      expect(first).toContain('001_init.sql');
      const second = await runMigrations({ databaseUrl: testUrl });
      expect(second).toEqual(first);

      await pool.connect();
      poolConnected = true;
      const tables = await pool.query<{ table_name: string }>(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
         ORDER BY table_name`,
      );
      expect(tables.rows.map((row) => row.table_name)).toEqual([
        'decisions',
        'eval_runs',
        'events',
        'intent_accounts',
        'intent_audits',
        'ledger',
        'proposals',
        'turns',
      ]);

      const ledgerColumns = await pool.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'ledger'`,
      );
      expect(ledgerColumns.rows.map((row) => row.column_name)).toEqual(
        expect.arrayContaining([
          'id',
          'proposal_id',
          'idempotency_key',
          'requested',
          'confirmed',
          'outcome',
          'attempts',
          'error',
          'created_at',
          'updated_at',
        ]),
      );

      const eventConstraints = await pool.query<{ constraint_type: string }>(
        `SELECT constraint_type FROM information_schema.table_constraints
         WHERE table_name = 'events' AND constraint_type IN ('UNIQUE', 'FOREIGN KEY', 'PRIMARY KEY')
         ORDER BY constraint_type`,
      );
      expect(eventConstraints.rows.map((row) => row.constraint_type)).toEqual([
        'FOREIGN KEY',
        'PRIMARY KEY',
        'UNIQUE',
      ]);

      const indexes = await pool.query<{ indexname: string }>(
        `SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`,
      );
      const names = indexes.rows.map((row) => row.indexname);
      expect(names).toEqual(
        expect.arrayContaining([
          'turns_status_idx',
          'turns_lease_idx',
          'events_turn_seq_idx',
          'proposals_state_idx',
          'ledger_proposal_idx',
          'eval_runs_case_idx',
        ]),
      );

      await pool.query(`INSERT INTO turns (id, account_id) VALUES ('turn_x', 'showcase')`);

      await runMigrations({ databaseUrl: testUrl, reset: true });
      const afterReset = await pool.query<{ count: number }>('SELECT count(*)::int AS count FROM turns');
      expect(afterReset.rows[0]!.count).toBe(0);
      const recreated = await runMigrations({ databaseUrl: testUrl });
      expect(recreated).toEqual(first);

      await pool.end();
      poolConnected = false;
    } finally {
      if (poolConnected) {
        await pool.end().catch(() => undefined);
      }
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.end();
    }
  }, 30000);
});
