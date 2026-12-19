'use client';

import { useState } from 'react';
import type { Trace } from './evals-data';
import s from '../ui/styles/evals.module.css';

const wrap = (value: string) =>
  value.split('_').map((part, i, all) => (i < all.length - 1 ? <span key={i}>{part}_<wbr /></span> : part));

export function FailureTrace({ trace, codeHref }: { trace: Trace; codeHref?: string }) {
  const [run, setRun] = useState(1);
  const r = trace.runs[run];
  const row = (label: string, value: string, judged: boolean, href?: string) => (
    <div className={s.traceRow}>
      <dt>{label}</dt>
      <dd>
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer" className={s.traceLink}>
            {wrap(value)}
            <span className="sr-only"> (opens the rule on GitHub)</span>
          </a>
        ) : wrap(value)}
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
        {row('Reason code', r.codes.length ? r.codes.join(', ') : 'none', false, r.codes.includes('unsupported_exclusion') ? codeHref : undefined)}
      </dl>
    </div>
  );
}
