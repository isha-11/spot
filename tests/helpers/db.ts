import { Client } from 'pg';

export const TEST_DATABASE_URL =
  process.env.DATABASE_URL || 'postgres://spot:spot@localhost:5432/spot';

export async function canConnect(url: string): Promise<boolean> {
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 1500 });
  try {
    await client.connect();
    await client.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    try {
      await client.end();
    } catch {
    }
  }
}

export function withDatabase(url: string, databaseName: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${databaseName}`;
  return parsed.toString();
}

export const dbAvailable = await canConnect(TEST_DATABASE_URL);
