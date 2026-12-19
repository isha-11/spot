'use client';

import { useState } from 'react';
import type { Behavior, Run } from './evals-data';
import s from '../ui/styles/evals.module.css';

function Runs({ label, runs }: { label: string; runs: Run[] }) {
  return (
    <div className={s.runRow}>
      <span className={s.runLabel}>{label}</span>
      <ul className={s.chips}>
        {runs.map((r, i) => (
          <li key={i} className={r.right ? s.chipOk : s.chipBad}>
            {r.decision} <span aria-label={r.right ? 'right' : 'wrong'}>{r.right ? '✓' : '✗'}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function BehaviorGrid({ behaviors }: { behaviors: Behavior[] }) {
  const [selected, setSelected] = useState(1);
  const b = behaviors[selected];
  return (
    <div className={s.behaviors}>
      <div className={s.tiles} role="group" aria-label="Behaviors">
        {behaviors.map((x, i) => (
          <button key={x.num} type="button" className={s.tile} aria-pressed={i === selected} onClick={() => setSelected(i)}>
            <span className={s.tileNum}>{x.num}</span>
            <span>{x.name}</span>
          </button>
        ))}
      </div>
      <article className={s.detail} aria-live="polite">
        <div className={s.detailHead}>
          <h3 className={s.detailQ}>{b.question}</h3>
          <span className={s.tag}>{b.category}</span>
        </div>
        {b.halves.map((half) => (
          <div key={`${half.caseId}${half.queryId}`} className={s.half}>
            <p className={s.halfTop}>
              {half.tag ? <strong>{half.tag}</strong> : null}
              <code className={s.id}>{half.caseId} / {half.queryId}</code>
              <code className={s.query}>{half.query}</code>
            </p>
            <p className={s.context}>{half.context}</p>
            <p className={s.expected}>
              Expected action <span className={s.chipNeutral}>{half.expected}</span>
            </p>
            <Runs label="Unguided" runs={half.unguided} />
            <Runs label="Spot" runs={half.spot} />
          </div>
        ))}
        <p className={s.design}>
          <strong>Test design</strong> {b.design}
        </p>
      </article>
    </div>
  );
}
