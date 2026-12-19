'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { Decision, LedgerEntry, Proposal, Turn } from '../lib/types';
import { clientGet, clientPost } from './api';
import { IntentRow } from './IntentRow';
import { buildRows, canDecide, groupRows, usd, type IntentAudit } from './intent-view';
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
  const [filter, setFilter] = useState<string>('all');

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
  const rows = useMemo(
    () => (data && audit ? buildRows(audit, data.proposals, data.decisions, data.ledger) : []),
    [data, audit],
  );
  const waiting = rows.filter((r) => canDecide(r, readOnly)).length;
  const questions = rows.filter((r) => r.decision === 'investigate' && r.question).length;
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

  const business = audit?.input.business;
  const name = business?.name ?? turn?.accountId ?? null;
  const failed = turn?.status === 'failed';
  const nextStep = working
    ? 'Spot is still reviewing. This page updates by itself.'
    : failed
      ? 'This review failed. You can start another below.'
      : !audit?.findings
        ? 'No findings yet. Nothing to approve.'
        : waiting > 0
          ? `${waiting} ${waiting === 1 ? 'change is' : 'changes are'} waiting for your approval. Nothing is applied until you approve it.`
          : questions > 0 && !readOnly
            ? `Spot has ${questions} ${questions === 1 ? 'question' : 'questions'} for you. Your answer starts a new review.`
            : 'Nothing needs your approval right now.';
  const activeFilter = groups.some((g) => g.decision === filter) ? filter : 'all';
  const shown = activeFilter === 'all' ? groups : groups.filter((g) => g.decision === activeFilter);

  useEffect(() => {
    if (filter !== 'all' && !groups.some((g) => g.decision === filter)) setFilter('all');
  }, [filter, groups]);

  return (
    <div className={s.paper}>
      <header className={s.hero}>
        <p className={s.eyebrow}>{name ? `${name} · ` : ''}Search review · <Link href="/how-it-works" className={s.inlineLink}>How Spot works</Link></p>
        <h1 className={s.title}>{name ? `Review ${name}’s searches` : 'Review searches'}</h1>
        {audit?.findings && !working ? (
          <p className={s.lede}>Each search below has a recommended next move. Nothing changes until you approve.</p>
        ) : null}
        <p className={s.demo}>Demo: made-up business and numbers. No real spend.</p>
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

      {audit && business ? (
        <section className={s.context} aria-labelledby="ctx-h">
          <div>
            <h2 className={s.ctxTitle} id="ctx-h">About {business.name}</h2>
            <p className={s.ctxLine}>{business.facts[0]?.text ?? 'No business facts were provided.'}</p>
            <details className={s.details}>
              <summary>View business details</summary>
              {business.facts.length > 1 ? (
                <ul className={s.facts}>
                  {business.facts.slice(1).map((f) => <li key={f.id}>{f.text}</li>)}
                </ul>
              ) : null}
              <p className={s.fine}>A <b>qualified lead</b> is a visitor who took a real step, such as asking for a quote. A click alone does not count.</p>
            </details>
          </div>
          <div className={s.next}>
            <h2 className={s.ctxTitle}>Your next step</h2>
            <p className={s.nextText}>{nextStep}</p>
            <dl className={s.totals}>
              <div><dt>Searches</dt><dd>{totals.count}</dd></div>
              <div><dt>Spent so far</dt><dd>{usd(totals.cost)}</dd></div>
              <div><dt>Qualified leads</dt><dd>{totals.leads}</dd></div>
            </dl>
          </div>
        </section>
      ) : null}

      {groups.length > 0 ? (
        <nav className={s.filters} aria-label="Filter searches by recommendation">
          <button type="button" className={s.chip} aria-pressed={activeFilter === 'all'} onClick={() => setFilter('all')}>
            All <span className={s.chipCount}>{rows.length}</span>
          </button>
          {groups.map((g) => (
            <button key={g.decision} type="button" className={s.chip} aria-pressed={activeFilter === g.decision} onClick={() => setFilter(g.decision)}>
              {g.short} <span className={s.chipCount}>{g.rows.length}</span>
            </button>
          ))}
        </nav>
      ) : null}

      {shown.map((g) => (
        <section key={g.decision} className={s.group} aria-labelledby={`g-${g.decision}`}>
          <h2 id={`g-${g.decision}`} className={s.groupTitle}>
            {g.title} <span className={s.count}>{g.rows.length}</span>
          </h2>
          <p className={s.fine}>{g.blurb} <span className={s.consequence}>{g.consequence}</span></p>
          {g.decision === 'exclude' && g.rows.some((r) => canDecide(r, readOnly)) ? (
            <div className={s.explain}>
              <p><b>Approve block</b> asks the ad account to stop showing your ad for that one exact search, in its group of ads. Spot then checks the account to confirm.</p>
              <p><b>Reject</b> means not now. The search keeps running and nothing changes. It is not a block.</p>
            </div>
          ) : null}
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
          <button type="button" className={s.btn} onClick={reAudit} disabled={readOnly || starting || !!working}>
            {starting ? 'Starting' : 'Review again'}
          </button>
          {actionError ? <p className={s.error} role="alert">{actionError}</p> : null}
        </footer>
      ) : null}
    </div>
  );
}
