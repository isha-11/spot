import 'dotenv/config';
import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';

const DEFAULT_DATABASE_URL = 'postgres://spot:spot@localhost:5432/spot';

type DbGlobal = typeof globalThis & { __spotPool?: Pool };

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL || DEFAULT_DATABASE_URL;
  return new Pool({ connectionString });
}

export function getPool(): Pool {
  const g = globalThis as DbGlobal;
  if (!g.__spotPool) {
    g.__spotPool = createPool();
  }
  return g.__spotPool;
}

export function getDatabaseUrl(): string {
  return process.env.DATABASE_URL || DEFAULT_DATABASE_URL;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[],
): Promise<QueryResult<T>> {
  return getPool().query<T>(text, params);
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function closeDb(): Promise<void> {
  const g = globalThis as DbGlobal;
  if (g.__spotPool) {
    const pool = g.__spotPool;
    g.__spotPool = undefined;
    await pool.end();
  }
}
