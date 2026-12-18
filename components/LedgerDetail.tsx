import type { LedgerEntry } from '../lib/types';
import { Badge } from './Badge';
import { diffRequestedConfirmed, formatValue, outcomeLabel, stateTone } from './format';

export function LedgerDetail({ entry }: { entry: Partial<LedgerEntry> & { outcome: string } }) {
  const rows = diffRequestedConfirmed(entry.requested, entry.confirmed);
  const partial = entry.outcome === 'partially_applied';
  return (
    <section className={`ledger-detail${partial ? ' ledger-partial' : ''}`} aria-label="Ledger entry">
      <h4>
        Ledger <Badge tone={stateTone(entry.outcome)}>{entry.outcome.replace(/_/g, ' ')}</Badge>
      </h4>
      {partial ? (
        <p className="warn-text" role="status">
          Partially applied. The write was accepted but the read-back did not show the change. This is not a success.
        </p>
      ) : (
        <p className="muted small">{outcomeLabel(entry.outcome)}</p>
      )}
      <p className="muted small">
        Attempts: {entry.attempts ?? 0}
        {entry.idempotencyKey ? (
          <>
            {' '}
            · key <code>{entry.idempotencyKey}</code>
          </>
        ) : null}
      </p>
      {entry.error ? (
        <p className="error-text" role="alert">
          Error: {entry.error}
        </p>
      ) : null}
      <div className="table-wrap">
        <table>
          <caption className="sr-only">Requested versus confirmed</caption>
          <thead>
            <tr>
              <th scope="col">Field</th>
              <th scope="col">Requested</th>
              <th scope="col">Confirmed</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={3} className="muted">
                  Nothing recorded yet.
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.key} className={entry.confirmed && r.differs ? 'differs' : undefined}>
                  <th scope="row">{r.key}</th>
                  <td>{formatValue(r.requested)}</td>
                  <td>{entry.confirmed ? formatValue(r.confirmed) : 'not confirmed'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
