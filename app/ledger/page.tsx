import Link from 'next/link';
import type { LedgerEntry, ProposalTarget } from '../../lib/types';
import { serverGet } from '../../components/api';
import { Badge } from '../../components/Badge';
import {
  changeTypeLabel,
  describeTarget,
  diffRequestedConfirmed,
  formatDateTime,
  formatValue,
  stateTone,
} from '../../components/format';

export const dynamic = 'force-dynamic';

type Row = LedgerEntry & { turnId?: string; accountId?: string; type?: string; target?: ProposalTarget };

export default async function LedgerPage() {
  const res = await serverGet<{ entries?: Row[] }>('/api/ledger');
  const entries = res.ok && Array.isArray(res.data?.entries) ? res.data.entries : [];

  return (
    <>
      <h1>Ledger</h1>
      <p className="muted">Every applied change, as requested and as confirmed by reading the account back. Newest first.</p>
      {!res.ok ? (
        <p className="error-text" role="alert">
          Could not load the ledger: {res.error}
        </p>
      ) : entries.length === 0 ? (
        <div className="card empty">
          <p>The ledger is empty. Nothing has been applied.</p>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <caption className="sr-only">Ledger entries</caption>
            <thead>
              <tr>
                <th scope="col">Updated</th>
                <th scope="col">Change</th>
                <th scope="col">Outcome</th>
                <th scope="col">Attempts</th>
                <th scope="col">Requested</th>
                <th scope="col">Confirmed</th>
                <th scope="col">Error</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => {
                const diff = diffRequestedConfirmed(e.requested, e.confirmed);
                return (
                  <tr key={e.id} className={e.outcome === 'partially_applied' ? 'row-partial' : undefined}>
                    <td>{formatDateTime(e.updatedAt)}</td>
                    <td>
                      {e.type ? changeTypeLabel(e.type) : 'change'}
                      <br />
                      <span className="muted small">{describeTarget(e.target)}</span>
                      <br />
                      {e.turnId ? (
                        <Link href={`/t/${e.turnId}`} className="small">
                          turn
                        </Link>
                      ) : null}
                    </td>
                    <td>
                      <Badge tone={stateTone(e.outcome)}>{String(e.outcome).replace(/_/g, ' ')}</Badge>
                    </td>
                    <td className="num">{e.attempts}</td>
                    <td>
                      <KV pairs={diff.map((d) => [d.key, d.requested])} />
                    </td>
                    <td>
                      {e.confirmed ? (
                        <KV pairs={diff.map((d) => [d.key, d.confirmed])} />
                      ) : (
                        <span className="muted">not confirmed</span>
                      )}
                    </td>
                    <td>{e.error ?? ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function KV({ pairs }: { pairs: Array<[string, unknown]> }) {
  return (
    <ul className="kv">
      {pairs.map(([k, v]) => (
        <li key={k}>
          <span className="muted">{k}:</span> {formatValue(v)}
        </li>
      ))}
    </ul>
  );
}
