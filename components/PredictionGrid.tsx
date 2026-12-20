'use client';

import { useState } from 'react';
import s from '../ui/styles/evaluation-trace.module.css';

type Query = { id: string; text: string; expected: string; baseline: (string | null)[]; raw: string[]; final: string[] };
const layers = [
  ['Unguided model', 'baseline'],
  ['Guided model', 'raw'],
  ['Spot', 'final'],
] as const;
const labels: Record<string, string> = {
  exclude: 'Block', investigate: 'Ask the owner', keep: 'Keep', mismatch: 'Fix the page', wait: 'Wait',
};

export function PredictionGrid({ queries, runs }: { queries: Query[]; runs: number }) {
  const [column, setColumn] = useState(() => queries.findIndex(q => q.id === 'c029 / q2'));
  const sample = queries[column];
  const correct = sample.final.filter(d => d === sample.expected).length;
  const textCounts = new Map<string, number>();
  for (const q of queries) textCounts.set(q.text, (textCounts.get(q.text) ?? 0) + 1);
  return (
    <div className={s.trace}>
      <p>Per-query accuracy · {queries.length} synthetic searches × {runs} runs. Each column is one search. We score the Unguided model (plain prompt), the Guided model (Spot’s prompt, raw model output before code checks) and Spot (final output after code checks), each against the same expected label.</p>
      <div className={s.key}><span>■ Correct</span><span>× Wrong</span><span>– Missing</span></div>
      {layers.map(([name, stage]) => {
        const results = queries.flatMap(q => q[stage].map(d => d === null ? null : d === q.expected));
        const score = results.filter(Boolean).length;
        return (
          <div className={s.layer} key={name}>
            <strong>{name}</strong>
            <b>{score}/{results.length}</b>
            <svg viewBox={`0 -3 ${queries.length * 12} ${runs * 12 + 6}`} aria-hidden="true"
              onClick={event => {
                const { left, width } = event.currentTarget.getBoundingClientRect();
                setColumn(Math.min(queries.length - 1, Math.max(0, Math.floor((event.clientX - left) / width * queries.length))));
              }}>
              {results.map((ok, i) => {
                const x = Math.floor(i / runs) * 12;
                const y = (i % runs) * 12;
                if (ok === null) return <path key={i} className={s.missing} d={`M${x + 1} ${y + 6}h10`} />;
                return ok
                  ? <rect key={i} x={x + 1} y={y + 1} width="10" height="10" rx="2" />
                  : <path key={i} d={`M${x + 2} ${y + 2}l8 8m0 -8l-8 8`} />;
              })}
              <rect className={s.outline} x={column * 12} y="-2" width="12" height={runs * 12 + 4} rx="2" />
            </svg>
          </div>
        );
      })}
      <label className={s.picker}>Inspect saved predictions
        <select value={column} onChange={e => setColumn(Number(e.target.value))}>
          {queries.map((q, i) => (
            <option key={q.id} value={i}>
              {i + 1}. {q.text}{textCounts.get(q.text)! > 1 ? ` (${q.id})` : ''}
            </option>
          ))}
        </select>
      </label>
      <div className={s.detail} data-error={correct !== runs} aria-live="polite">
        <div>
          <h3>{sample.id === 'c029 / q2' ? 'One correct answer overturned' : `${correct} of ${runs} Spot decisions correct`}</h3>
          <p><code>{sample.id}</code> · Expected: <strong>{labels[sample.expected]}</strong></p>
          {sample.id === 'c029 / q2' ? <>
            <code>run 2 · unsupported_exclusion</code>
            <p>The guard couldn’t verify the evidence for <code>exclude</code> and downgraded it to Ask the owner. Accuracy fell by one decision. Harmful exclusions stayed at zero.</p>
          </> : <p>“{sample.text}”</p>}
        </div>
        <table>
          <thead><tr><th>Run</th><th>Unguided model</th><th>Guided model</th><th>Spot</th></tr></thead>
          <tbody>{sample.final.map((_, i) => (
            <tr key={i}>
              <th scope="row">{i + 1}</th>
              {layers.map(([name, stage]) => {
                const action = sample[stage][i];
                if (action === null) return <td key={stage} className={s.missing}>– Missing</td>;
                return <td key={stage} data-error={action !== sample.expected} aria-label={`${name}: ${labels[action]}, ${action === sample.expected ? 'correct' : 'wrong'}`}>
                  {action === sample.expected ? '✓' : '×'} {labels[action]}
                </td>;
              })}
            </tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  );
}
