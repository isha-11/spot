'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { Decision, LedgerEntry, Proposal, Turn } from '../lib/types';
import { clientGet, clientPost, STATIC_DEMO } from './api';
import { IntentRow } from './IntentRow';
import { buildRows, canDecide, groupRows, isAlreadyBlocked, usd, type IntentAudit } from './intent-view';
import { StorySwitcher } from './StorySwitcher';
import { ReviewUpdate, type UpdatePhase } from './ReviewUpdate';
import { compareReviews, latestOwnerFact, type Clarification } from './review-change';
import { useTurnRefresh } from './useTurnRefresh';
import s from '../ui/styles/intent.module.css';

export type TurnPayload = {
  turn: Turn;
  proposals: Proposal[];
  decisions: Decision[];
  ledger: LedgerEntry[];
  audit?: IntentAudit | null;
  readOnly?: boolean;
  clarification?: Clarification | null;
  latestReviewId?: string | null;
};

export function TurnView({ turnId }: { turnId: string }) {
  const router = useRouter();
  const [data, setData] = useState<TurnPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>('all');
  const [navTo, setNavTo] = useState<string | null>(null);
  const [navAnswered, setNavAnswered] = useState(false);
  const [focusToken, setFocusToken] = useState(0);
  const [jump, setJump] = useState<{ id: string; n: number } | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);
  const filtersRef = useRef<HTMLElement>(null);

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
    setRetryError(null);
    setFilter('all');
    setJump(null);
    setLoading(true);
    void refetch();
  }, [refetch]);
  useEffect(() => {
    setNavTo((prev) => (prev === turnId ? prev : null));
  }, [turnId]);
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
  const questions = rows.filter((r) => r.decision === 'investigate' && r.question && !isAlreadyBlocked(r)).length;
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
    if (res.data?.turnId) goTo(res.data.turnId, false);
    else setActionError('No new review was returned.');
  }

  function resetStory() {
    if (!data || starting) return;
    if (!window.confirm('Reset this story to its starting point? Your simulated decisions and answers in this browser will be cleared.')) return;
    setActionError(null);
    void (async () => {
      setStarting(true);
      try {
        const { resetPagesStory } = await import('./pages-sandbox');
        const id = resetPagesStory(data.turn.accountId);
        if (id === turnId) window.location.reload();
        else router.push(`/t/${encodeURIComponent(id)}`);
      } catch (e) {
        setActionError(e instanceof Error ? e.message : 'Could not reset the story.');
      } finally {
        setStarting(false);
      }
    })();
  }

  function goTo(id: string, answered: boolean) {
    setNavTo(id);
    setNavAnswered(answered);
    setFilter('all');
    setJump(null);
    setFocusToken((n) => n + 1);
    router.push(`/t/${id}`);
  }

  async function retryReview() {
    if (!data) return;
    setStarting(true);
    setRetryError(null);
    const res = await clientPost<{ turnId: string }>('/api/audits', { accountId: data.turn.accountId });
    setStarting(false);
    if (!res.ok) return setRetryError(res.error);
    if (res.data?.turnId) goTo(res.data.turnId, true);
    else setRetryError('No new review was returned.');
  }

  useEffect(() => {
    if (!jump) return;
    const el = document.getElementById(`r-${jump.id}`);
    if (!el) return;
    const nav = filtersRef.current;
    const sticky = nav && getComputedStyle(nav).position === 'sticky' ? nav.getBoundingClientRect().height : 0;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - sticky - 12), behavior: reduce ? 'auto' : 'smooth' });
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
    el.focus({ preventScroll: true });
  }, [jump]);

  const turn = data && data.turn.id === turnId ? data.turn : undefined;
  const navigating = navTo !== null && (navTo === turnId ? !turn : true);
  const working = !navigating && turn && (turn.status === 'queued' || turn.status === 'running');
  const clarification = !navigating ? data?.clarification ?? null : null;
  const latestId = !navigating ? data?.latestReviewId ?? null : null;
  const outdated = !!latestId && data?.readOnly !== false;
  const settled = !!turn && !navigating && !working && turn.status !== 'failed';
  const hasFindings = settled && !!audit?.findings;
  const fromNav = navTo === turnId;
  const showUpdate = navigating || (fromNav && !turn && !!error) || (!!clarification && !!turn);
  const phase: UpdatePhase = navigating
    ? !turn && error && navTo === turnId ? 'error' : 'loading'
    : turn?.status === 'queued' ? 'queued'
    : turn?.status === 'running' ? 'running'
    : turn?.status === 'failed' ? 'failed'
    : 'completed';
  const change = useMemo(
    () => (clarification && hasFindings ? compareReviews(clarification, rows) : null),
    [clarification, hasFindings, rows],
  );
  const ownerFact = !clarification && !navigating && audit && audit.input.business.version > 1 ? latestOwnerFact(audit.input.business.facts) : null;

  const business = !navigating ? audit?.input.business : undefined;
  const name = business?.name ?? turn?.accountId ?? null;
  const failed = turn?.status === 'failed';
  const nextStep = outdated
    ? 'Open the latest review to continue. Nothing here can be approved.'
    : working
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

  const rowIds = useMemo(() => new Set(rows.map((r) => r.queryId)), [rows]);
  const searchText = clarification ? rows.find((r) => r.queryId === clarification.queryId)?.text ?? null : null;

  return (
    <div className={s.paper}>
      <header className={s.hero}>
        <h1 className={s.title}>{name && !navigating ? `Search review: ${name}` : 'Search review'}</h1>
        {hasFindings && !outdated ? <p className={s.lede}>Each search below has a recommended next move.</p> : null}
        <p className={s.demo}>
          {STATIC_DEMO
            ? 'Prepared interactive walkthrough: made-up business and numbers. Your decisions and confirmations are simulated in this browser only. No live model calls, and nothing here reviews your own answers.'
            : 'Demo: made-up business and numbers. No real spend.'}
        </p>
        {outdated ? (
          <p className={s.readonly} role="status">
            This is an earlier review. The business information has changed.{' '}
            <Link className={s.inlineLink} href={`/t/${encodeURIComponent(latestId!)}`}>View latest review</Link>
          </p>
        ) : data && readOnly && !navigating ? (
          <p className={s.readonly} role="status">Read only. You can look, but nothing here can be changed.</p>
        ) : null}
      </header>

      {showUpdate ? (
        <ReviewUpdate
          phase={phase}
          clarification={clarification}
          answered={!!clarification || (fromNav && navAnswered)}
          searchText={searchText}
          change={change}
          readOnly={readOnly}
          error={error}
          focusToken={fromNav || navigating ? focusToken : 0}
          retrying={starting}
          retryError={retryError}
          canJump={(id) => rowIds.has(id) && settled}
          onJump={(id) => {
            setFilter('all');
            setJump((j) => ({ id, n: (j?.n ?? 0) + 1 }));
          }}
          onRetry={() => void retryReview()}
          onRecheck={() => {
            setLoading(true);
            void refetch();
          }}
        />
      ) : null}

      {loading && !navigating ? <p className={s.fine} role="status">Loading review…</p> : null}
      {error && !data && !showUpdate ? <p className={s.error} role="alert">Could not load this review: {error}</p> : null}
      {error && data && !navigating ? <p className={s.fine}>Last refresh failed: {error}</p> : null}

      {working && !clarification ? <p className={s.working} role="status">Spot is still reading your searches. This page updates by itself.</p> : null}
      {turn?.status === 'failed' && !clarification && !navigating ? <p className={s.error} role="alert">This review failed. You can start another.</p> : null}
      {turn && settled && !audit ? (
        <p className={s.fine}>No search review is attached to this turn.</p>
      ) : null}
      {audit && !audit.findings && settled ? <p className={s.fine}>Spot has no findings yet for these searches.</p> : null}

      {!!turn && !navigating && !working && audit && business && !readOnly && !outdated && !starting ? (
        <StorySwitcher key={`${turnId}:${business.id}`} businessId={business.id} />
      ) : null}

      {settled && audit && business ? (
        <section className={s.context} aria-labelledby="ctx-h">
          <div>
            <h2 className={s.ctxTitle} id="ctx-h">About {business.name}</h2>
            <p className={s.ctxLine}>{business.facts[0]?.text ?? 'No business facts were provided.'}</p>
            {ownerFact ? (
              <div className={s.ownerFact}>
                <p className={s.ownerLabel}>Latest saved answer from the owner</p>
                {ownerFact.question ? <p className={s.fine}>Question: {ownerFact.question}</p> : null}
                <p className={s.ownerAnswer}>{ownerFact.answer}</p>
              </div>
            ) : null}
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
            {outdated ? <Link className={s.inlineLink} href={`/t/${encodeURIComponent(latestId!)}`}>View latest review</Link> : null}
            <dl className={s.totals}>
              <div><dt>Searches</dt><dd>{totals.count}</dd></div>
              <div><dt>Spent so far</dt><dd>{usd(totals.cost)}</dd></div>
              <div><dt>Qualified leads</dt><dd>{totals.leads}</dd></div>
            </dl>
          </div>
        </section>
      ) : null}

      {hasFindings && groups.length > 0 ? (
        <nav ref={filtersRef} className={s.filters} aria-label="Filter searches by recommendation">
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

      {(hasFindings ? shown : []).map((g) => (
        <section key={g.decision} className={s.group} aria-labelledby={`g-${g.decision}`}>
          <h2 id={`g-${g.decision}`} className={s.groupTitle}>
            {g.title} <span className={s.count}>{g.rows.length}</span>
          </h2>
          <p className={s.fine}>{g.blurb} <span className={s.consequence}>{g.consequence}</span></p>
          {g.decision === 'exclude' && g.rows.some((r) => canDecide(r, readOnly)) ? (
            <div className={s.explain}>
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
                onNavigate={(id) => goTo(id, true)}
              />
            ))}
          </ul>
        </section>
      ))}

      {turn && !navigating && !outdated && !(failed && clarification) ? (
        <footer className={s.foot}>
          {STATIC_DEMO ? (
            <button type="button" className={s.btn} onClick={resetStory} disabled={starting}>
              {starting ? 'Resetting' : 'Reset story'}
            </button>
          ) : (
            <button type="button" className={s.btn} onClick={reAudit} disabled={readOnly || starting || !!working}>
              {starting ? 'Starting' : 'Review again'}
            </button>
          )}
          {actionError ? <p className={s.error} role="alert">{actionError}</p> : null}
        </footer>
      ) : null}
    </div>
  );
}
