import { serverGet } from '../../components/api';
import { aggregateRuns, failingRuns, normalizeRun, type EvalRunIn } from '../../components/aggregate';
import { formatMs, formatPct, formatUsd } from '../../components/format';

export const dynamic = 'force-dynamic';

export default async function EvalsPage() {
  const res = await serverGet<{ runs?: EvalRunIn[] }>('/api/evals');
  const runs = res.ok && Array.isArray(res.data?.runs) ? res.data.runs.map(normalizeRun) : [];
  const aggregates = aggregateRuns(runs);
  const failing = failingRuns(runs);

  return (
    <>
      <h1>Evals</h1>
      <p className="note">
        Labels are scenario-authored expected outcomes, not ground truth. These numbers say how Spot did against
        scenarios someone wrote, not how he would do on a real account.
      </p>
      {!res.ok ? (
        <p className="error-text" role="alert">
          Could not load eval runs: {res.error}
        </p>
      ) : runs.length === 0 ? (
        <div className="card empty">
          <p>No eval runs recorded. Run <code>npm run eval</code> to produce some.</p>
        </div>
      ) : (
        <>
          <h2>By suite, version and model</h2>
          <div className="table-wrap">
            <table>
              <caption className="sr-only">Aggregated eval results</caption>
              <thead>
                <tr>
                  <th scope="col">Suite</th>
                  <th scope="col">Version</th>
                  <th scope="col">Model</th>
                  <th scope="col">Runs</th>
                  <th scope="col">Cases</th>
                  <th scope="col">Precision</th>
                  <th scope="col">Recall</th>
                  <th scope="col">Trap pass</th>
                  <th scope="col">Evidence acc.</th>
                  <th scope="col">Consistency</th>
                  <th scope="col">Mean cost</th>
                  <th scope="col">Mean latency</th>
                  <th scope="col">Runs with failures</th>
                </tr>
              </thead>
              <tbody>
                {aggregates.map((a) => (
                  <tr key={a.key}>
                    <td>{a.suite}</td>
                    <td>{a.agentVersion}</td>
                    <td>{a.model}</td>
                    <td className="num">{a.runs}</td>
                    <td className="num">{a.cases}</td>
                    <td className="num">{formatPct(a.precision)}</td>
                    <td className="num">{formatPct(a.recall)}</td>
                    <td className="num">{formatPct(a.trapPassRate)}</td>
                    <td className="num">{formatPct(a.evidenceAccuracy)}</td>
                    <td className="num">{formatPct(a.consistency)}</td>
                    <td className="num">{formatUsd(a.cost)}</td>
                    <td className="num">{formatMs(a.latencyMs)}</td>
                    <td className="num">{a.failingRuns}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h2>Failures</h2>
          {failing.length === 0 ? (
            <p className="muted">No recorded run reported a failure.</p>
          ) : (
            <div className="table-wrap">
              <table>
                <caption className="sr-only">Runs with failures</caption>
                <thead>
                  <tr>
                    <th scope="col">Suite</th>
                    <th scope="col">Version</th>
                    <th scope="col">Case</th>
                    <th scope="col">Run</th>
                    <th scope="col">Failures</th>
                    <th scope="col">Trace</th>
                  </tr>
                </thead>
                <tbody>
                  {failing.map((r) => (
                    <tr key={r.id}>
                      <td>{r.suite}</td>
                      <td>{r.agentVersion}</td>
                      <td>{r.caseId}</td>
                      <td className="num">{r.runIndex}</td>
                      <td>
                        <ul className="kv">
                          {r.failures.map((f, i) => (
                            <li key={i}>{f}</li>
                          ))}
                        </ul>
                      </td>
                      <td>{r.tracePath ? <code>{r.tracePath}</code> : <span className="muted">none</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h2>Per-case runs</h2>
          <div className="table-wrap">
            <table>
              <caption className="sr-only">Per-case eval runs</caption>
              <thead>
                <tr>
                  <th scope="col">Suite</th>
                  <th scope="col">Version</th>
                  <th scope="col">Case</th>
                  <th scope="col">Run</th>
                  <th scope="col">Precision</th>
                  <th scope="col">Recall</th>
                  <th scope="col">Trap pass</th>
                  <th scope="col">Evidence acc.</th>
                  <th scope="col">Cost</th>
                  <th scope="col">Latency</th>
                  <th scope="col">Failures</th>
                  <th scope="col">Trace</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id} className={r.failures.length ? 'row-fail' : undefined}>
                    <td>{r.suite}</td>
                    <td>{r.agentVersion}</td>
                    <td>{r.caseId}</td>
                    <td className="num">{r.runIndex}</td>
                    <td className="num">{formatPct(r.precision)}</td>
                    <td className="num">{formatPct(r.recall)}</td>
                    <td className="num">{formatPct(r.trapPassRate)}</td>
                    <td className="num">{formatPct(r.evidenceAccuracy)}</td>
                    <td className="num">{formatUsd(r.cost)}</td>
                    <td className="num">{formatMs(r.latencyMs)}</td>
                    <td className="num">{r.failures.length}</td>
                    <td>{r.tracePath ? <code>{r.tracePath}</code> : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
