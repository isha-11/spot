'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { checkClarification, isRefurbishedQuestion, NARROW_NO, NARROW_YES, type ScopeFact } from './clarify-scope';
import { STATIC_DEMO } from './api';
import s from '../ui/styles/intent.module.css';
import c from '../ui/styles/clarify.module.css';

export type SubmitResult = { ok: true; turnId: string } | { ok: false; error: string };

type Props = {
  idp: string;
  question: string;
  facts: ScopeFact[];
  readOnly: boolean;
  submit: (answer: string) => Promise<SubmitResult>;
  onOpen: (turnId: string) => void;
};

export function ClarifyAsk({ idp, question, facts, readOnly, submit, onOpen }: Props) {
  const [answer, setAnswer] = useState('');
  const [review, setReview] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [phase, setPhase] = useState<'idle' | 'saving' | 'opening'>('idle');
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const heading = useRef<HTMLParagraphElement>(null);
  const uid = useId();
  const check = useMemo(() => checkClarification(question, answer, facts), [question, answer, facts]);
  const choiceOnly = STATIC_DEMO && isRefurbishedQuestion(question) && checkClarification(question, 'yes', facts).kind === 'simple';
  const busy = phase !== 'idle';
  const locked = readOnly || busy;
  const showCheck = review && check.kind !== 'ok' && !busy;

  useEffect(() => {
    if (!showCheck) return;
    heading.current?.focus();
    heading.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, [showCheck]);

  async function send(text: string) {
    const value = text.trim();
    if (readOnly || inFlight.current || !value) return;
    inFlight.current = true;
    setError(null);
    setSent(value);
    setPhase('saving');
    const res = await submit(value);
    if (res.ok) {
      setPhase('opening');
      onOpen(res.turnId);
      return;
    }
    inFlight.current = false;
    setSent(null);
    setPhase('idle');
    setAnswer(value);
    setError(res.error);
  }

  function onPrimary() {
    if (check.kind !== 'ok') return setReview(true);
    void send(answer);
  }

  function edit() {
    setReview(false);
    setTimeout(() => field.current?.focus(), 0);
  }

  const errId = `${idp}-err`;
  const headId = `${uid}-t`;

  if (choiceOnly) {
    return (
      <div className={s.ask}>
        <p className={s.label} id={`${idp}-a`}>{question}</p>
        <p className={s.fine} id={`${idp}-ah`}>
          This is a prepared walkthrough. Choose an answer to move to the next prepared review. Nothing is sent anywhere, no live model reviews it, and it does not change an ad account.
        </p>
        {!busy ? (
          <div className={c.choices} role="group" aria-labelledby={`${idp}-a`}>
            <button type="button" className={s.btn} onClick={() => void send(NARROW_YES)} disabled={locked}>{NARROW_YES}</button>
            <button type="button" className={s.btnGhost} onClick={() => void send(NARROW_NO)} disabled={locked}>{NARROW_NO}</button>
          </div>
        ) : (
          <div className={c.saving} role="status">
            <span className={c.spinner} aria-hidden="true" />
            Opening the prepared review…
            <p>Your answer: “{sent}”</p>
          </div>
        )}
        {error ? <p className={s.error} id={`${idp}-err`} role="alert">{error} Try again.</p> : null}
      </div>
    );
  }

  return (
    <div className={s.ask}>
      <label htmlFor={`${idp}-a`} className={s.label}>{question}</label>
      <p className={s.fine} id={`${idp}-ah`}>
        {STATIC_DEMO
          ? 'This is a prepared walkthrough. Your answer is simulated in this browser only, no live model reviews it, and it does not change an ad account.'
          : 'Sending your answer starts a new review of these searches with your answer included. It does not change your ad account.'}
      </p>
      <textarea
        id={`${idp}-a`}
        ref={field}
        aria-describedby={`${idp}-ah${error ? ` ${errId}` : ''}`}
        aria-invalid={error ? true : undefined}
        className={s.input}
        rows={2}
        value={answer}
        onChange={(e) => { setAnswer(e.target.value); setReview(false); }}
        disabled={locked}
      />

      {showCheck && check.kind === 'broad' ? (
        <div className={c.scope} role="group" aria-labelledby={headId}>
          <p className={c.scopeTitle} id={headId} tabIndex={-1} ref={heading}>Check the scope before saving</p>
          <p>
            Profile: <b>{check.fact.text}</b> You said <span className={c.quote}>“{check.statement}”</span>.
            Do you mean only <b>refurbished</b> machines, or no machines at all?
          </p>
          <p>The demo cannot replace the base profile, so Spot will not save a denial of all machines.</p>
          <p className={s.fine}>Choose an answer to save it and start a new review.</p>
          <div className={c.choices}>
            <button type="button" className={s.btn} onClick={() => void send(check.narrow)} disabled={readOnly}>{check.narrow}</button>
            <button type="button" className={s.btnGhost} onClick={edit} disabled={readOnly}>Edit my answer</button>
          </div>
        </div>
      ) : null}

      {showCheck && check.kind === 'simple' ? (
        <div className={c.scope} role="group" aria-labelledby={headId}>
          <p className={c.scopeTitle} id={headId} tabIndex={-1} ref={heading}>Confirm what “{check.polarity === 'yes' ? 'Yes' : 'No'}” covers</p>
          <p>The question is only about <b>refurbished</b> commercial espresso machines. The profile already says Northwind sells new ones, and this answer does not change that.</p>
          <p className={s.fine}>Choose an answer to save it and start a new review.</p>
          <div className={c.choices}>
            <button type="button" className={s.btn} onClick={() => void send(check.narrow)} disabled={readOnly}>{check.narrow}</button>
            <button type="button" className={s.btnGhost} onClick={() => void send(check.alternate)} disabled={readOnly}>{check.alternate}</button>
            <button type="button" className={s.btnGhost} onClick={edit} disabled={readOnly}>Edit my answer</button>
          </div>
        </div>
      ) : null}

      {!showCheck && !busy ? (
        <button type="button" className={s.btn} onClick={onPrimary} disabled={locked || !answer.trim()}>
          Answer and re-review
        </button>
      ) : null}

      {busy ? (
        <div className={c.saving} role="status">
          <span className={c.spinner} aria-hidden="true" />
          {phase === 'saving' ? 'Saving your answer…' : 'Saved. Opening updated review…'}
          <p>Your answer: “{sent}”</p>
        </div>
      ) : null}
      {error ? <p className={s.error} id={errId} role="alert">{error} Your answer is kept above. Try again.</p> : null}
    </div>
  );
}
