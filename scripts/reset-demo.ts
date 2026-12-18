import 'dotenv/config';
import { closeDb } from '../lib/db';
import { resetDemo } from '../lib/demo';

async function main(): Promise<void> {
  const result = await resetDemo();
  console.log(
    `demo reset: ${result.turnsDeleted} demo turns deleted, showcase reseeded (${result.showcase.proposals} proposals)`,
  );
}

main()
  .then(() => closeDb())
  .catch(async (error) => {
    console.error('reset failed:', error instanceof Error ? error.message : error);
    await closeDb().catch(() => undefined);
    process.exit(1);
  });
