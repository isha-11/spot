'use client';

import { useId, useMemo, useRef, useState } from 'react';
import { checkClarification, type ScopeFact } from './clarify-scope';
import s from './intent.module.css';
import c from './clarify.module.css';

export type SubmitResult = { ok: true } | { ok: false; error: string };

type Props = {
  idp: string;
  question: string;
  facts: ScopeFact[];
  readOnly: boolean;
  submit: (answer: string) => Promise<SubmitResult>;
};

export function ClarifyAsk({ idp, question, facts, readOnly, submit }: Props) {
  const [answer, setAnswer] = useState('');
  const [review, setReview] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const uid = useId();
  const check = useMemo(() => checkClarification(question, answer, facts), [question, answer, facts]);
  const saving = sent !== null;
  const locked = readOnly || saving;

  async function send(text: string) {
    const value = text.trim();
    if (inFlight.current || !value) return;
    inFlight.current = true;
    setError(null);
    setSent(value);
    const res = await submit(value);
    if (res.ok) return;
    inFlight.current = false;
    setSent(null);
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

  const showCheck = review && check.kind !== 'ok' && !saving;
  const errId = `${idp}-err`;

  return (
    <div className={s.ask}>
      <label htmlFor={`${idp}-a`} className={s.label}>{question}</label>
      <p className={s.fine} id={`${idp}-ah`}>
        Sending your answer starts a new review of these searches with your answer included. It does not change your ad account.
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
        <div className={c.scope} role="group" aria-labelledby={`${uid}-t`}>
          <p className={c.scopeTitle} id={`${uid}-t`}>Check the scope before saving</p>
          <p>Existing fact in the profile: <b>{check.fact.text}</b></p>
          <p>You said: <span className={c.quote}>“{check.statement}”</span></p>
          <p>Do you mean only <b>refurbished</b> machines, or no machines at all? This question is only about refurbished ones.</p>
          <p>This demo cannot replace the base business profile, so Spot will not save “no machines at all”. It would contradict the fact above.</p>
          <div className={c.choices}>
            <button type="button" className={s.btn} onClick={() => void send(check.narrow)}>{check.narrow}</button>
            <button type="button" className={s.btnGhost} onClick={edit}>Edit my answer</button>
          </div>
        </div>
      ) : null}

      {showCheck && check.kind === 'simple' ? (
        <div className={c.scope} role="group" aria-labelledby={`${uid}-t`}>
          <p className={c.scopeTitle} id={`${uid}-t`}>Confirm what “{check.polarity === 'yes' ? 'Yes' : 'No'}” covers</p>
          <p>The question is only about <b>refurbished</b> commercial espresso machines. The profile already says Northwind sells new ones, and this answer does not change that.</p>
          <div className={c.choices}>
            <button type="button" className={s.btn} onClick={() => void send(check.narrow)}>{check.narrow}</button>
            <button type="button" className={s.btnGhost} onClick={() => void send(check.alternate)}>{check.alternate}</button>
            <button type="button" className={s.btnGhost} onClick={edit}>Edit my answer</button>
          </div>
        </div>
      ) : null}

      {!showCheck && !saving ? (
        <button type="button" className={s.btn} onClick={onPrimary} disabled={locked || !answer.trim()}>
          Answer and re-review
        </button>
      ) : null}

      {saving ? (
        <div className={c.saving} role="status">
          <span className={c.spinner} aria-hidden="true" />Saving your answer. Opening updated review…
          <p>Your answer: “{sent}”</p>
        </div>
      ) : null}
      {error ? <p className={s.error} id={errId} role="alert">{error} Your answer is kept above. Try again.</p> : null}
    </div>
  );
}
