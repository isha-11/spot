import { processNextProposal, type ApplierOptions } from '../lib/applier';
import { MockAdsClient } from '../lib/mock-ads-client';

export type ApplierLoopOptions = Partial<Omit<ApplierOptions, 'client'>> & {
  pollIntervalMs?: number;
  client?: MockAdsClient;
  signal?: AbortSignal;
  batchSize?: number;
  onError?: (error: unknown) => void;
  applierOptions?: Partial<ApplierOptions>;
};

function envPollIntervalMs(): number {
  const raw = process.env.APPLIER_POLL_MS;
  if (!raw) return 500;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 500;
}

function waitForPoll(
  ms: number,
  registerWake: (wake: (() => void) | null) => void,
): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      registerWake(null);
      resolve();
    }, ms);
    registerWake(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

export async function startApplierLoop(options: ApplierLoopOptions = {}): Promise<void> {
  const pollIntervalMs = options.pollIntervalMs ?? envPollIntervalMs();
  const batchSize = options.batchSize ?? 10;
  const client = options.client ?? new MockAdsClient();
  const logError =
    options.onError ??
    ((error: unknown) => {
      console.error(
        '[applier]',
        error instanceof Error ? error.message : error,
      );
    });

  const applierOptions: ApplierOptions = {
    ...(options as ApplierOptions),
    ...(options.applierOptions ?? {}),
    client,
  };
  delete (applierOptions as { pollIntervalMs?: number }).pollIntervalMs;
  delete (applierOptions as { signal?: AbortSignal }).signal;
  delete (applierOptions as { batchSize?: number }).batchSize;
  delete (applierOptions as { onError?: (error: unknown) => void }).onError;
  delete (applierOptions as { applierOptions?: Partial<ApplierOptions> }).applierOptions;

  let stopped = false;
  let wakePoll: (() => void) | null = null;

  const requestStop = () => {
    if (stopped) return;
    stopped = true;
    const wake = wakePoll;
    wakePoll = null;
    if (wake) wake();
  };

  const onSignal = () => requestStop();
  const onExternalAbort = () => requestStop();

  process.once('SIGTERM', onSignal);
  process.once('SIGINT', onSignal);
  if (options.signal) {
    if (options.signal.aborted) {
      stopped = true;
    } else {
      options.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  try {
    while (!stopped) {
      let processed = 0;
      while (!stopped && processed < batchSize) {
        try {
          const result = await processNextProposal(applierOptions);
          if (!result) break;
          processed += 1;
        } catch (error) {
          logError(error);
          break;
        }
      }

      if (stopped) break;
      await waitForPoll(pollIntervalMs, (wake) => {
        wakePoll = wake;
        if (stopped) {
          const current = wakePoll;
          wakePoll = null;
          if (current) current();
        }
      });
    }
  } finally {
    process.removeListener('SIGTERM', onSignal);
    process.removeListener('SIGINT', onSignal);
    options.signal?.removeEventListener('abort', onExternalAbort);
    wakePoll = null;
  }
}
