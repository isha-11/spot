import { startApplierLoop } from './applier-loop';
import { startTurnLoop } from './runner';

function leaseOptions(): { leaseTtlMs?: number; leaseRenewMs?: number } {
  const ttl = Number((process.env.WORKER_LEASE_TTL_MS ?? '').trim());
  if (!Number.isFinite(ttl) || ttl <= 0) return {};
  return { leaseTtlMs: ttl, leaseRenewMs: Math.max(250, Math.floor(ttl / 3)) };
}

async function main(): Promise<void> {
  console.log('spot worker starting');
  await Promise.all([startTurnLoop(leaseOptions()), startApplierLoop()]);
}

main().catch((error) => {
  console.error('worker failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
