'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { leftAloneLine, stepAction, stepDone, type Step } from './guided-model';
import { isAlreadyBlocked, usd, type RowView } from './intent-view';
import { VERDICT } from './verdicts';
import type { OwnerFact } from './review-change';
import g from '../ui/styles/guided.module.css';

type Props = {
  name: string;
  steps: Step[];
  rows: RowView[];
  answer: { question: string | null; answer: string } | null;
  ownerFact: OwnerFact | null;
  onGoTo: (i: number) => void;
  onReset: () => void;
  resetting: boolean;
  switcher: ReactNode;
  allRows: ReactNode;
  focusToken: number;
};

/** Receipt of what the visitor did, what Spot left alone, and the ways to go on. */
export function EndCard({ name, steps, rows, answer, ownerFact, onGoTo, onReset, resetting, switcher, allRows, focusToken }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  const seen = useRef(0);
  useEffect(() => {
    if (focusToken === seen.current) return;
    seen.current = focusToken;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: 'start', behavior: 'auto' });
  }, [focusToken]);

  const blocks = steps.map((st, i) => ({ st, i })).filter((x) => x.st.kind === 'block');
  const asks = steps.map((st, i) => ({ st, i })).filter((x) => x.st.kind === 'ask');
  const left = rows.filter((r) => r.decision === 'mismatch' || r.decision === 'wait' || r.decision === 'keep');
  const already = rows.filter(isAlreadyBlocked);
  const approved = blocks.filter((b) => stepAction(b.st.row) === 'approve');
  const spentOnApproved = approved.reduce((a, b) => a + b.st.row.costCents, 0);
  const leadsOnApproved = approved.reduce((a, b) => a + b.st.row.qualifiedLeads, 0);
  const open = steps.filter((st) => !stepDone(st)).length;
  const given = answer ?? (ownerFact ? { question: ownerFact.question, answer: ownerFact.answer } : null);

  return (
    <section className={g.end} aria-labelledby="end-h" id="end">
      <div>
        <p className={g.eyebrow}>{steps.length === 0 ? 'Nothing to approve' : 'Review complete'}</p>
        <h2 className={g.h2} id="end-h" tabIndex={-1} ref={heading}>
          {steps.length === 0 ? 'Nothing here needs your approval' : open === 0 ? 'Here is what you did' : 'Here is where you are'}
        </h2>
        {steps.length === 0 ? (
          <p className={g.fine}>Spot found no search to block and no question to ask. What it left alone is below, with the reason for each.</p>
        ) : null}
      </div>

      <div className={g.receipt}>
        <div className={g.rHead}>
          <p className={g.rTitle}>{name}</p>
          <p className={g.rSub}>Simulated review · fictional account</p>
        </div>

        {blocks.length > 0 ? (
          <div className={g.rBlock}>
            <p className={g.rLabel}>Blocks</p>
            <ul className={g.rList}>
              {blocks.map(({ st, i }) => {
                const a = stepAction(st.row);
                return (
                  <li key={st.row.queryId} className={g.rItem}>
                    <span className={g.rQuery}>“{st.row.text}”</span>
                    <span className={`${g.rTag} ${g[`rTag_${a ?? 'open'}`]}`}>
                      {a === 'approve' ? 'Approved' : a === 'reject' ? 'Rejected' : 'Not decided'}
                    </span>
                    <p className={g.rNote}>
                      {a === 'approve'
                        ? 'Exact negative added in this simulation. The search no longer shows your ad.'
                        : a === 'reject'
                          ? 'Not blocked. The search keeps running.'
                          : <button type="button" className={g.linkBtn} onClick={() => onGoTo(i)}>Go to this step</button>}
                    </p>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        {asks.length > 0 || given ? (
          <div className={g.rBlock}>
            <p className={g.rLabel}>Your answer</p>
            {given ? (
              <p className={g.rQuery}>{given.question ? <>Spot asked: {given.question}<br /></> : null}You answered: {given.answer}</p>
            ) : (
              asks.map(({ st, i }) => (
                <p key={st.row.queryId} className={g.rNote}>
                  Not answered yet: “{st.row.text}”.{' '}
                  <button type="button" className={g.linkBtn} onClick={() => onGoTo(i)}>Go to this step</button>
                </p>
              ))
            )}
          </div>
        ) : null}

        {left.length + already.length > 0 ? (
          <div className={g.rBlock}>
            <p className={g.rLabel}>Spot left these alone</p>
            <ul className={g.rList}>
              {left.map((r) => (
                <li key={r.queryId} className={g.rItem}>
                  <span className={g.rQuery}>“{r.text}”</span>
                  <span className={`${g.stamp} ${g[`stamp_${r.decision}`]}`}>{VERDICT[r.decision!]}</span>
                  <p className={g.rNote}>{leftAloneLine(r)}</p>
                </li>
              ))}
              {already.map((r) => (
                <li key={r.queryId} className={g.rItem}>
                  <span className={g.rQuery}>“{r.text}”</span>
                  <span className={g.rTag}>Already blocked</span>
                  <p className={g.rNote}>An existing negative keyword already stops this search.</p>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {approved.length > 0 ? (
          <p className={g.rTotal}>
            Approved blocks cover <span className={g.num}>{usd(spentOnApproved)}</span> spent so far, with <span className={g.num}>{leadsOnApproved}</span> qualified {leadsOnApproved === 1 ? 'lead' : 'leads'}.
          </p>
        ) : null}
      </div>

      <div className={g.endActions}>
        <button type="button" className={g.endBtn} onClick={onReset} disabled={resetting}>{resetting ? 'Resetting' : 'Reset story'}</button>
        {switcher}
      </div>

      <details className={g.all}>
        <summary>See all {rows.length} searches</summary>
        {allRows}
      </details>
    </section>
  );
}
