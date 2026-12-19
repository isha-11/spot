'use client';

import { useEffect, useRef } from 'react';
import type { TurnEvent } from '../lib/types';
import { clientGet, STATIC_DEMO } from './api';
import { RELEVANT_REFETCH_EVENTS } from './format';

/** Calls onRelevant (debounced) on relevant turn events. SSE first, polling fallback. */
export function useTurnRefresh(turnId: string, onRelevant: () => void): void {
  const cb = useRef(onRelevant);
  cb.current = onRelevant;

  useEffect(() => {
    if (STATIC_DEMO) return;
    let closed = false;
    let es: EventSource | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    let debounce: ReturnType<typeof setTimeout> | null = null;
    let lastSeq = 0;

    const ingest = (events: TurnEvent[]) => {
      let relevant = false;
      for (const e of events) {
        if (e.seq > lastSeq) {
          lastSeq = e.seq;
          if (RELEVANT_REFETCH_EVENTS.has(e.type)) relevant = true;
        }
      }
      if (!relevant) return;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => cb.current(), 250);
    };

    const tick = async () => {
      const res = await clientGet<{ events: TurnEvent[] }>(
        `/api/turns/${encodeURIComponent(turnId)}/events?afterSeq=${lastSeq}`,
      );
      if (!closed && res.ok && Array.isArray(res.data?.events)) ingest(res.data.events);
    };

    const startPolling = () => {
      if (poll || closed) return;
      void tick();
      poll = setInterval(tick, 2000);
    };

    if (typeof EventSource === 'undefined') {
      startPolling();
    } else {
      es = new EventSource(`/api/turns/${encodeURIComponent(turnId)}/stream`);
      es.addEventListener('turn', (msg) => {
        try {
          ingest([JSON.parse((msg as MessageEvent).data) as TurnEvent]);
        } catch {
          /* ignore malformed frame */
        }
      });
      es.onerror = () => {
        es?.close();
        es = null;
        startPolling();
      };
    }

    return () => {
      closed = true;
      es?.close();
      if (poll) clearInterval(poll);
      if (debounce) clearTimeout(debounce);
    };
  }, [turnId]);
}
