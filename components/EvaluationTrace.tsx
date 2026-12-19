import report from '../eval/intent/results/dev-live-verified.json';
import s from '../ui/styles/evaluation-trace.module.css';

const queries = report.cases.flatMap(c => c.queries);
const layers = [
  ['Unguided model', 'llm-raw', 'final'],
  ['Guided model', 'spot', 'raw'],
  ['After safeguards', 'spot', 'final'],
] as const;
const sample = report.cases.find(c => c.id === 'c029')!.queries.find(q => q.id === 'q2')!;
const column = queries.indexOf(sample);
const labels: Record<string, string> = { exclude: 'Block', investigate: 'Ask the owner' };

export function EvaluationTrace() {
  return (
    <div className={s.trace}>
      <p>We scored {queries.length} synthetic searches against their expected actions. Each column is one search, repeated three times. The guided model sees Spot’s instructions. The last grid shows what survives the checks.</p>
      <div className={s.key}><span>■ Correct</span><span>× Wrong</span></div>
      {layers.map(([name, system, stage]) => {
        const results = queries.flatMap(q => q.predictions[system].map(p => p[stage] === q.expected));
        const score = results.filter(Boolean).length;
        return (
          <div className={s.layer} key={name}>
            <strong>{name}</strong>
            <b>{score}/{results.length}</b>
            <svg viewBox={`0 -3 ${queries.length * 12} ${report.runs * 12 + 6}`} aria-hidden="true">
              {results.map((ok, i) => {
                const x = Math.floor(i / report.runs) * 12;
                const y = (i % report.runs) * 12;
                return ok
                  ? <rect key={i} x={x + 1} y={y + 1} width="10" height="10" rx="2" />
                  : <path key={i} d={`M${x + 2} ${y + 2}l8 8m0 -8l-8 8`} />;
              })}
              <rect className={s.outline} x={column * 12} y="-2" width="12" height={report.runs * 12 + 4} rx="2" />
            </svg>
          </div>
        );
      })}
      <div className={s.detail}>
        <div>
          <h3>Column {column + 1}: one correct answer overturned</h3>
          <p>“{sample.text}” · Expected: <strong>{labels[sample.expected]}</strong></p>
          <p>In run 2, the safeguard couldn’t verify the evidence for a block. Spot chose to ask the owner instead. That cost one correct answer. We count harmful blocks separately: those exclude a search that should stay eligible.</p>
        </div>
        <table>
          <thead><tr><th>Run</th><th>Guided model</th><th>After safeguards</th></tr></thead>
          <tbody>{sample.predictions.spot.map((p, i) => (
            <tr key={i}>
              <th scope="row">{i + 1}</th>
              <td>{labels[p.raw]}</td>
              <td data-error={p.final !== sample.expected}>{p.final === sample.expected ? '✓' : '×'} {labels[p.final]}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  );
}
