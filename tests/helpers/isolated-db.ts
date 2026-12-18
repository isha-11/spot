import { Client } from 'pg';
import { runMigrations } from '../../db/migrate';
import { closeDb } from '../../lib/db';
import { TEST_DATABASE_URL, withDatabase } from './db';

export type IsolatedDb = { setup: () => Promise<void>; teardown: () => Promise<void> };

/** Creates a private Postgres database for one test file and points lib/db at it. */
export function isolatedDb(prefix: string): IsolatedDb {
  const dbName = `${prefix}_${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`;
  const adminUrl = withDatabase(TEST_DATABASE_URL, 'postgres');
  const savedUrl = process.env.DATABASE_URL;

  return {
    async setup() {
      const admin = new Client({ connectionString: adminUrl });
      await admin.connect();
      await admin.query(`CREATE DATABASE ${dbName}`);
      await admin.end();
      await closeDb();
      process.env.DATABASE_URL = withDatabase(TEST_DATABASE_URL, dbName);
      await runMigrations();
    },
    async teardown() {
      await closeDb();
      if (savedUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = savedUrl;
      const admin = new Client({ connectionString: adminUrl });
      await admin.connect();
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.end();
    },
  };
}
