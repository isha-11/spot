import type { ProposalEvidence } from '../lib/types';
import { formatValue } from './format';

export function EvidenceTable({ evidence }: { evidence: Partial<ProposalEvidence> | null | undefined }) {
  const rows = Array.isArray(evidence?.rows) ? evidence.rows : [];
  const metrics = evidence?.metrics && typeof evidence.metrics === 'object' ? Object.entries(evidence.metrics) : [];
  const cols = Array.from(new Set(rows.flatMap((r) => Object.keys(r.values ?? {}))));
  const win = evidence?.window;

  if (rows.length === 0 && metrics.length === 0) {
    return <p className="muted">No evidence attached.</p>;
  }

  return (
    <div className="evidence">
      {win ? (
        <p className="muted small">
          Window: {win.from} to {win.to}
        </p>
      ) : null}
      {metrics.length > 0 ? (
        <dl className="metrics">
          {metrics.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{formatValue(v)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {rows.length > 0 ? (
        <div className="table-wrap">
          <table>
            <caption className="sr-only">Evidence rows</caption>
            <thead>
              <tr>
                <th scope="col">Source</th>
                <th scope="col">Id</th>
                {cols.map((c) => (
                  <th key={c} scope="col">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.id}-${i}`}>
                  <td>{r.source}</td>
                  <td>
                    <code>{r.id}</code>
                  </td>
                  {cols.map((c) => (
                    <td key={c} className="num">
                      {formatValue(r.values?.[c])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
