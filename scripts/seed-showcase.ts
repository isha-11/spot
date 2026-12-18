import 'dotenv/config';
import { closeDb } from '../lib/db';
import { seedShowcase } from '../lib/demo';

async function main(): Promise<void> {
  const force = process.argv.includes('--force');
  const result = await seedShowcase({ force });
  console.log(
    result.seeded
      ? `showcase seeded: ${result.turnId}, ${result.proposals} proposals, ${result.events} events`
      : `showcase already present: ${result.turnId} (use --force to rebuild)`,
  );
}

main()
  .then(() => closeDb())
  .catch(async (error) => {
    console.error('seed failed:', error instanceof Error ? error.message : error);
    await closeDb().catch(() => undefined);
    process.exit(1);
  });
