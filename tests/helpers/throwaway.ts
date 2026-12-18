import { Client } from 'pg';
import { runMigrations } from '../../db/migrate';
import { closeDb } from '../../lib/db';
import { TEST_DATABASE_URL, withDatabase } from './db';
import { startMockServer, type MockServer } from './mock-server';

export const MOCK_TOKEN = 'test-token';

export type Throwaway = {
  server: MockServer;
  teardown: () => Promise<void>;
};

/** Creates a throwaway database and mock Ads server and points the process env at them. */
export async function setupThrowaway(prefix: string, extraEnv: Record<string, string> = {}): Promise<Throwaway> {
  const dbName = `${prefix}_${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`;
  const adminUrl = withDatabase(TEST_DATABASE_URL, 'postgres');
  const keys = ['DATABASE_URL', 'MOCK_ADS_URL', 'MOCK_ADS_TOKEN', ...Object.keys(extraEnv)];
  const saved: Record<string, string | undefined> = {};
  for (const k of keys) saved[k] = process.env[k];

  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${dbName}`);
  await admin.end();
  process.env.DATABASE_URL = withDatabase(TEST_DATABASE_URL, dbName);
  await runMigrations({ databaseUrl: process.env.DATABASE_URL });
  const server = await startMockServer({ staticToken: MOCK_TOKEN });
  process.env.MOCK_ADS_URL = server.url;
  process.env.MOCK_ADS_TOKEN = MOCK_TOKEN;
  Object.assign(process.env, extraEnv);

  return {
    server,
    teardown: async () => {
      await closeDb();
      await server.close();
      const a = new Client({ connectionString: adminUrl });
      await a.connect();
      await a.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await a.end();
      for (const k of keys) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    },
  };
}

export function jsonPost(url: string, body?: unknown, headers: Record<string, string> = {}): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export function cookiesFrom(response: Response): Record<string, string> {
  const out: Record<string, string> = {};
  for (const header of response.headers.getSetCookie()) {
    const [pair] = header.split(';');
    const [name, value] = pair!.split('=');
    out[name!.trim()] = value!.trim();
  }
  return out;
}

export async function newVisitor(): Promise<{ cookie: string; accountId: string; turnId: string; visitorId: string }> {
  const { POST } = await import('../../app/api/demo/sandbox/route');
  const response = await POST(jsonPost('http://localhost/api/demo/sandbox'));
  const body = (await response.json()) as { accountId: string; turnId: string };
  const visitorId = cookiesFrom(response).spot_visitor!;
  return { cookie: `spot_visitor=${visitorId}`, visitorId, ...body };
}
