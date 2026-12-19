'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import type { ReviewChange, Clarification } from './review-change';
import { ALREADY_BLOCKED_NOTE, nextActionFor } from './review-change';
import type { Decision } from '../lib/intent/contracts';
import u from '../ui/styles/review-update.module.css';

export type UpdatePhase = 'loading' | 'queued' | 'running' | 'failed' | 'completed' | 'error';

type Props = {
  phase: UpdatePhase;
  clarification: Clarification | null;
  /** True when this review was started by an owner answer. */
  answered: boolean;
  /** Text of the answered search; falls back to the clarification's search id. */
  searchText: string | null;
  change: ReviewChange | null;
  readOnly: boolean;
  error: string | null;
  /** Increments when the panel should take focus and scroll into view (after navigation). */
  focusToken: number;
  retrying: boolean;
  retryError: string | null;
  canJump: (queryId: string) => boolean;
  onJump: (queryId: string) => void;
  onRetry: () => void;
  onRecheck: () => void;
};

const stepsFor = (answered: boolean) => [answered ? 'Answer saved' : 'Review requested', 'Waiting to start', 'Reviewing searches', 'Done'];

function stepIndex(phase: UpdatePhase): number {
  switch (phase) {
    case 'loading':
      return 0;
    case 'queued':
      return 1;
    case 'running':
      return 2;
    case 'completed':
      return 3;
    default:
      return 0;
  }
}

const PENDING_TEXT = (answered: boolean): Record<'loading' | 'queued' | 'running', string> =>
  answered
    ? {
        loading: 'Your answer is saved. Opening the new review.',
        queued: 'Your answer is saved. The new review is waiting to start.',
        running: 'Spot is reviewing your searches again with your answer included.',
      }
    : {
        loading: 'Starting a new review.',
        queued: 'The new review is waiting to start.',
        running: 'Spot is reviewing your searches again.',
      };

export function ReviewUpdate(p: Props) {
  const ref = useRef<HTMLElement>(null);
  const seen = useRef(0);

  useEffect(() => {
    if (p.focusToken === seen.current) return;
    seen.current = p.focusToken;
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  }, [p.focusToken]);

  const { phase, clarification: c } = p;
  const pending = phase === 'loading' || phase === 'queued' || phase === 'running';
  const search = p.searchText ?? c?.queryId ?? null;
  const done = phase === 'completed' && !!p.change;

  return (
    <section ref={ref} tabIndex={-1} className={done ? `${u.panel} ${u.strip}` : u.panel} aria-labelledby="ru-h" data-phase={phase}>
      {done ? (
        <h2 id="ru-h" className={u.stripTitle}>What changed</h2>
      ) : (
        <>
          <p className={u.eyebrow}>{pending ? 'Updating' : 'Review'}</p>
          <h2 id="ru-h" className={u.title}>
            {phase === 'failed'
              ? 'The new review did not finish'
              : phase === 'error'
                ? 'Could not open the new review'
                : p.answered ? 'Re-reviewing with your answer' : 'Starting a new review'}
          </h2>
        </>
      )}

      {done ? null : c ? (
        <blockquote className={u.answer}>
          {search ? <p className={u.meta}>Search: <b>“{search}”</b></p> : null}
          <p className={u.meta}>Spot asked: {c.question}</p>
          <p className={u.said}>You answered: {c.answer}</p>
        </blockquote>
      ) : null}

      <div role="status" aria-live="polite" className={u.live}>
        {pending ? (
          <p className={u.pending}>
            <span className={u.bar} aria-hidden="true" />
            <span>{PENDING_TEXT(p.answered)[phase as 'loading' | 'queued' | 'running']}</span>
          </p>
        ) : null}
        {phase === 'completed' && p.change ? (
          <p className={u.sr}>{summaryLine(p.change, search)}</p>
        ) : null}
        {phase === 'failed' ? (
          <p>{p.answered ? 'Your answer is saved, and nothing was updated. ' : 'Nothing was updated. '}No ad changes were made.</p>
        ) : null}
        {phase === 'error' ? <p>{p.error ?? 'The review could not be loaded.'}</p> : null}
      </div>

      {pending ? (
        <ol className={u.steps} aria-label="Progress">
          {stepsFor(p.answered).map((label, i) => {
            const at = stepIndex(phase);
            const state = i < at ? 'done' : i === at ? 'now' : 'todo';
            return (
              <li key={label} className={u[`step_${state}`]} aria-current={state === 'now' ? 'step' : undefined}>
                {label}
                {state === 'done' ? <span className={u.sr}> (done)</span> : null}
              </li>
            );
          })}
        </ol>
      ) : null}

      {phase === 'error' ? (
        <div className={u.actions}>
          <button type="button" className={u.btn} onClick={p.onRecheck}>Try again</button>
        </div>
      ) : null}

      {pending && phase !== 'loading' ? (
        <p className={u.fine}>This page updates by itself. You can leave it open.</p>
      ) : null}

      {phase === 'failed' ? (
        <div className={u.actions}>
          <button type="button" className={u.btn} onClick={p.onRetry} disabled={p.retrying || p.readOnly}>
            {p.retrying ? 'Starting' : 'Retry the review'}
          </button>
          {c ? (
            <Link className={u.link} href={`/t/${encodeURIComponent(c.previousTurnId)}`}>Back to the previous review</Link>
          ) : null}
          <p className={u.fine}>Retrying uses your saved answer. You do not need to answer again.</p>
          {p.retryError ? <p className={u.error} role="alert">{p.retryError}</p> : null}
        </div>
      ) : null}

      {phase === 'completed' && p.change ? <Outcome {...p} change={p.change} search={search} /> : null}
    </section>
  );
}

function summaryLine(change: ReviewChange, search: string | null): string {
  const t = change.target;
  if (!t) return 'The review finished. The search you answered about is not part of it.';
  const what = search ? `for “${search}”` : 'for the answered search';
  return t.changed
    ? `The review finished. The recommendation ${what} changed from ${t.fromLabel} to ${t.toLabel}.`
    : `The review finished. The recommendation ${what} stayed ${t.toLabel}.`;
}

function Outcome(p: Props & { change: ReviewChange; search: string | null }) {
  const { change, clarification: c } = p;
  const t = change.target;
  const jump = (id: string, text: string) =>
    p.canJump(id) ? (
      <button type="button" className={u.jump} onClick={() => p.onJump(id)}>{text}</button>
    ) : null;

  const needsApproval = !!t && !t.alreadyBlocked && t.to === 'exclude' && t.proposalState === 'awaiting_approval';
  const counts = [
    `${change.changeCount} changed`,
    `${change.unchanged} unchanged`,
    ...(change.removed > 0 ? [`${change.removed} removed`] : []),
  ].join(', ');

  return (
    <div className={u.outcome}>
      {p.search ? <p className={u.searchLine}>Search: <b>“{p.search}”</b></p> : null}
      {t ? (
        <>
          <p className={u.verdict}>
            {t.changed ? (
              <>
                <span className={u.from}>{t.fromLabel}</span>
                <span aria-hidden="true"> → </span>
                <span className="sr-only"> changed to </span>
                <span className={u.to}>{t.toLabel}</span>
              </>
            ) : (
              <>Still <span className={u.to}>{t.toLabel}</span></>
            )}
            {needsApproval ? <span className={u.approval}>Approval required</span> : null}
          </p>
          {t.alreadyBlocked ? (
            <p className={u.held}>{ALREADY_BLOCKED_NOTE}</p>
          ) : t.blockedReason ? (
            <p className={u.held}>Held back by a safety check: {t.blockedReason}</p>
          ) : null}
          {!t.alreadyBlocked && t.to === 'investigate' && t.question ? (
            <p className={u.reason}><span className={u.label}>New question</span> {t.question}</p>
          ) : null}
          {jump(t.queryId, 'Go to this search')}
        </>
      ) : (
        <p className={u.lead}>The search you answered about is not part of this review.</p>
      )}

      <details className={u.rest}>
        <summary className={u.summary}>
          <span>Details and history</span>
          <span className={u.counts}>{counts}</span>
          <span className={u.chev} aria-hidden="true" />
        </summary>
        {t ? (
          <>
            <p className={u.next}><b>Next:</b> {t.alreadyBlocked ? 'Nothing to do. No new block is needed.' : nextActionFor(t.to as Decision | null, p.readOnly, t.proposalState)}</p>
            <p className={u.lead}>
              {t.changed ? 'The recommendation changed in this review.' : 'The recommendation stayed the same in this review.'}
            </p>
            {t.reason ? <p className={u.reason}><span className={u.label}>Why</span> {t.reason}</p> : null}
          </>
        ) : null}
        {c ? (
          <blockquote className={u.answer}>
            <p className={u.meta}>Spot asked: {c.question}</p>
            <p className={u.said}>You answered: {c.answer}</p>
          </blockquote>
        ) : null}
        {c ? (
          <Link className={u.link} href={`/t/${encodeURIComponent(c.previousTurnId)}`}>View the previous review</Link>
        ) : null}
        {change.others.length > 0 ? (
          <>
            <h3 className={u.sub}>Other recommendations that differ from the earlier review</h3>
            <ul className={u.list}>
              {change.others.map((o) => (
                <li key={o.queryId}>
                  <span className={u.q}>“{o.text}”</span>{' '}
                  <span className={u.from}>{o.fromLabel}</span>
                  <span aria-hidden="true"> → </span>
                  <span className="sr-only"> changed to </span>
                  <span className={u.to}>{o.toLabel}</span>
                  {o.alreadyBlocked ? <span className={u.fine}> {ALREADY_BLOCKED_NOTE}</span> : null}{' '}
                  {jump(o.queryId, 'Go to')}
                </li>
              ))}
            </ul>
            <p className={u.fine}>
              Spot reviews every search again each time, so these are not necessarily caused by your answer.
            </p>
          </>
        ) : null}
        <p className={u.fine}>
          {change.unchanged === 0
            ? change.others.length === 0 ? 'No other searches in this review.' : 'Every other search has a different recommendation.'
            : `${change.unchanged} other ${change.unchanged === 1 ? 'search is' : 'searches are'} unchanged.`}
          {change.removed > 0 ? ` ${change.removed} earlier ${change.removed === 1 ? 'search is' : 'searches are'} no longer included.` : ''}
          {change.changeCount === 0 ? ' No recommendations changed.' : ''}
        </p>
        <p className={u.fine}>Answering changed only what Spot knows about the business. It made no change to your ad account.</p>
      </details>
    </div>
  );
}
