import 'dotenv/config';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

const DEFAULT_DATABASE_URL = 'postgres://spot:spot@localhost:5432/spot';

export type MigrateOptions = {
  reset?: boolean;
  databaseUrl?: string;
};

export async function runMigrations(options: MigrateOptions = {}): Promise<string[]> {
  const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');
  const files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();
  const client = new Client({
    connectionString: options.databaseUrl || process.env.DATABASE_URL || DEFAULT_DATABASE_URL,
  });
  await client.connect();
  try {
    if (options.reset) {
      await client.query('DROP SCHEMA IF EXISTS public CASCADE');
      await client.query('CREATE SCHEMA public');
    }
    await client.query('BEGIN');
    for (const file of files) {
      const sql = await readFile(path.join(migrationsDir, file), 'utf8');
      await client.query(sql);
    }
    await client.query('COMMIT');
    return files;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
    }
    throw error;
  } finally {
    await client.end();
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const reset = process.argv.includes('--reset');
  runMigrations({ reset })
    .then((files) => {
      console.log(`migrations applied${reset ? ' (reset)' : ''}: ${files.join(', ')}`);
    })
    .catch((error) => {
      console.error('migration failed:', error instanceof Error ? error.message : error);
      process.exit(1);
    });
}
