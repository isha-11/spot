import { startApplierLoop } from './applier-loop';
import { startTurnLoop } from './runner';

async function main(): Promise<void> {
  console.log('spot worker starting');
  await Promise.all([startTurnLoop(), startApplierLoop()]);
}

main().catch((error) => {
  console.error('worker failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
