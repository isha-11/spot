'use client';

import { useState } from 'react';
import type { Trace } from './evals-data';
import s from '../ui/styles/evals.module.css';

export function FailureTrace({ trace }: { trace: Trace }) {
  const [run, setRun] = useState(1);
  const r = trace.runs[run];
  const row = (label: string, value: string, judged: boolean) => (
    <div className={s.traceRow}>
      <dt>{label}</dt>
      <dd>
        {value.split('_').map((part, i, all) => (i < all.length - 1 ? <span key={i}>{part}_<wbr /></span> : part))}
        {judged ? (
          value === trace.expected
            ? <span className={s.okMark} aria-label="right"> ✓</span>
            : <span className={s.badMark} aria-label="wrong"> ✗</span>
        ) : null}
      </dd>
    </div>
  );
  return (
    <div className={s.terminal}>
      <p className={s.traceHead}>
        <code>{trace.caseId} / {trace.queryId}</code> <code className={s.query}>{trace.query}</code>
      </p>
      <p className={s.traceContext}>{trace.context}</p>
      <div className={s.runTabs} role="group" aria-label="Run">
        {trace.runs.map((_, i) => (
          <button key={i} type="button" className={s.runBtn} aria-pressed={i === run} onClick={() => setRun(i)}>
            Run {i + 1}
          </button>
        ))}
      </div>
      <dl className={s.traceRows}>
        {row('Expected', trace.expected, false)}
        {row('Model output', r.raw ?? 'missing', true)}
        {row('After safeguards', r.final ?? 'missing', true)}
        {row('Reason code', r.codes.length ? r.codes.join(', ') : 'none', false)}
      </dl>
    </div>
  );
}
