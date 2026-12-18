'use client';

import { useEffect, useRef, useState } from 'react';
import type { TurnEvent } from '../lib/types';
import { clientGet } from './api';
import { mergeEvents, summarizeEvent } from './format';

type Props = { turnId: string; onEvent?: (event: TurnEvent) => void };
type Mode = 'connecting' | 'live' | 'polling';

export function EventStream({ turnId, onEvent }: Props) {
  const [events, setEvents] = useState<TurnEvent[]>([]);
  const [mode, setMode] = useState<Mode>('connecting');
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const lastSeq = useRef(0);
  const cb = useRef(onEvent);
  cb.current = onEvent;

  useEffect(() => {
    let closed = false;
    let es: EventSource | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;

    const ingest = (incoming: TurnEvent[]) => {
      const fresh = incoming.filter((e) => e.seq > lastSeq.current || !Number.isFinite(lastSeq.current));
      if (incoming.length === 0) return;
      for (const e of incoming) lastSeq.current = Math.max(lastSeq.current, e.seq);
      setEvents((prev) => mergeEvents(prev, incoming));
      for (const e of fresh) cb.current?.(e);
    };

    const poll = async () => {
      const res = await clientGet<{ events: TurnEvent[] }>(
        `/api/turns/${encodeURIComponent(turnId)}/events?afterSeq=${lastSeq.current}`,
      );
      if (!closed && res.ok && Array.isArray(res.data?.events)) ingest(res.data.events);
    };

    const startPolling = () => {
      if (timer || closed) return;
      setMode('polling');
      void poll();
      timer = setInterval(poll, 2000);
    };

    if (typeof EventSource === 'undefined') {
      startPolling();
    } else {
      es = new EventSource(`/api/turns/${encodeURIComponent(turnId)}/stream`);
      es.addEventListener('turn', (msg) => {
        try {
          ingest([JSON.parse((msg as MessageEvent).data) as TurnEvent]);
          setMode('live');
        } catch {
          /* ignore malformed frame */
        }
      });
      es.onopen = () => setMode('live');
      es.onerror = () => {
        es?.close();
        es = null;
        startPolling();
      };
    }

    return () => {
      closed = true;
      es?.close();
      if (timer) clearInterval(timer);
    };
  }, [turnId]);

  return (
    <section aria-label="Event stream" className="stream">
      <header className="card-head">
        <h2>Event stream</h2>
        <span className="muted small" aria-live="polite">
          {mode === 'live' ? 'live (SSE)' : mode === 'polling' ? 'polling' : 'connecting'} · {events.length} events
        </span>
      </header>
      {events.length === 0 ? (
        <p className="muted">No events yet.</p>
      ) : (
        <ol className="events">
          {events.map((e) => (
            <li key={e.seq} className={`event ev-${e.type.split('.')[0]}`}>
              <div className="event-line">
                <span className="seq">#{e.seq}</span>
                <code>{e.type}</code>
                <span className="summary">{summarizeEvent(e.type, e.payload)}</span>
                <button
                  type="button"
                  className="link"
                  aria-expanded={!!open[e.seq]}
                  onClick={() => setOpen((o) => ({ ...o, [e.seq]: !o[e.seq] }))}
                >
                  {open[e.seq] ? 'hide' : 'payload'}
                </button>
              </div>
              {open[e.seq] ? <pre>{JSON.stringify(e.payload, null, 2)}</pre> : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
