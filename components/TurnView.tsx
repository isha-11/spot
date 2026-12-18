'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Decision, LedgerEntry, Proposal, Turn } from '../lib/types';
import { clientGet, clientPost } from './api';
import { IntentRow } from './IntentRow';
import { buildRows, groupRows, usd, type IntentAudit } from './intent-view';
import { useTurnRefresh } from './useTurnRefresh';
import s from './intent.module.css';

export type TurnPayload = {
  turn: Turn;
  proposals: Proposal[];
  decisions: Decision[];
  ledger: LedgerEntry[];
  audit?: IntentAudit | null;
  readOnly?: boolean;
};

export function TurnView({ turnId }: { turnId: string }) {
  const router = useRouter();
  const [data, setData] = useState<TurnPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const current = useRef(turnId);
  current.current = turnId;
  const seq = useRef(0);

  const refetch = useCallback(async () => {
    const ticket = ++seq.current;
    const res = await clientGet<TurnPayload>(`/api/turns/${encodeURIComponent(turnId)}`);
    if (current.current !== turnId || ticket !== seq.current) return;
    setLoading(false);
    if (res.ok && res.data?.turn) {
      setData({
        ...res.data,
        proposals: res.data.proposals ?? [],
        decisions: res.data.decisions ?? [],
        ledger: res.data.ledger ?? [],
      });
      setError(null);
    } else if (!res.ok) setError(res.error);
  }, [turnId]);

  useEffect(() => {
    setData(null);
    setError(null);
    setActionError(null);
    setLoading(true);
    void refetch();
  }, [refetch]);
  useTurnRefresh(turnId, () => void refetch());

  const readOnly = data ? data.readOnly !== false : true;
  const audit = data?.audit ?? null;
  const groups = useMemo(
    () => (data && audit ? groupRows(buildRows(audit, data.proposals, data.decisions, data.ledger)) : []),
    [data, audit],
  );
  const totals = useMemo(() => {
    const q = audit?.input.queries ?? [];
    return {
      count: q.length,
      cost: q.reduce((a, x) => a + x.costCents, 0),
      leads: q.reduce((a, x) => a + x.qualifiedLeads, 0),
    };
  }, [audit]);

  async function reAudit() {
    if (!data) return;
    setStarting(true);
    setActionError(null);
    const res = await clientPost<{ turnId: string }>('/api/audits', { accountId: data.turn.accountId });
    setStarting(false);
    if (!res.ok) return setActionError(res.error);
    if (res.data?.turnId) router.push(`/t/${res.data.turnId}`);
    else setActionError('No new review was returned.');
  }

  const turn = data?.turn;
  const working = turn && (turn.status === 'queued' || turn.status === 'running');

  return (
    <div className={s.paper}>
      <header className={s.hero}>
        <p className={s.eyebrow}>Search review</p>
        <h1 className={s.title}>What Spot found in your searches</h1>
        {turn ? (
          <p className={s.lede}>
            {audit?.input.business.name ?? turn.accountId}: {totals.count} searches, {usd(totals.cost)} spent so far, {totals.leads} qualified leads so far.
          </p>
        ) : null}
        {readOnly ? <p className={s.readonly} role="status">Read only. You can look, but nothing here can be changed.</p> : null}
      </header>

      {loading ? <p className={s.fine} role="status">Loading review…</p> : null}
      {error && !data ? <p className={s.error} role="alert">Could not load this review: {error}</p> : null}
      {error && data ? <p className={s.fine}>Last refresh failed: {error}</p> : null}

      {working ? <p className={s.working} role="status">Spot is still reading your searches. This page updates by itself.</p> : null}
      {turn?.status === 'failed' ? <p className={s.error} role="alert">This review failed. You can start another.</p> : null}
      {turn && !working && turn.status !== 'failed' && !audit ? (
        <p className={s.fine}>No search review is attached to this turn.</p>
      ) : null}
      {audit && !audit.findings && !working ? <p className={s.fine}>Spot has no findings yet for these searches.</p> : null}

      {groups.map((g) => (
        <section key={g.decision} className={s.group} aria-labelledby={`g-${g.decision}`}>
          <h2 id={`g-${g.decision}`} className={s.groupTitle}>
            {g.title} <span className={s.count}>{g.rows.length}</span>
          </h2>
          <p className={s.fine}>{g.blurb}</p>
          <ul className={s.list}>
            {g.rows.map((r) => (
              <IntentRow
                key={r.queryId}
                row={r}
                audit={audit!}
                turnId={turnId}
                accountId={turn!.accountId}
                readOnly={readOnly}
                onChanged={() => void refetch()}
                onNavigate={(id) => router.push(`/t/${id}`)}
              />
            ))}
          </ul>
        </section>
      ))}

      {turn ? (
        <footer className={s.foot}>
          <button type="button" className={s.btn} onClick={reAudit} disabled={readOnly || starting}>
            {starting ? 'Starting' : 'Review again'}
          </button>
          {actionError ? <p className={s.error} role="alert">{actionError}</p> : null}
        </footer>
      ) : null}
    </div>
  );
}
