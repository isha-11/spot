import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Metadata } from 'next';
import { formatMs, formatPct, formatUsd } from '../../components/format';
import type { IntentReport, ReportCase } from '../../eval/intent/cli';
import { SUPPORTS, summarizeReportChanges, type InterventionSummary, type Support, type SystemSummary, type ViewSummary } from '../../eval/intent/score';
import styles from './evals.module.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Intent evals · Spot' };

const RESULTS = join(process.cwd(), 'eval', 'intent', 'results');

function candidateFiles(): string[] {
  let live: string[] = [];
  try {
    live = readdirSync(RESULTS).filter((f) => /^dev-live.*\.json$/.test(f));
  } catch {
    return ['dev.json'];
  }
  return [...live, 'dev.json'];
}

function loadReport(): { report: IntentReport; file: string } | null {
  let best: { report: IntentReport; file: string } | null = null;
  for (const file of candidateFiles()) {
    const path = join(RESULTS, file);
    if (!existsSync(path)) continue;
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as IntentReport;
      if (parsed?.schema === 1 && parsed.suite === 'dev' && parsed.summary?.systems && Array.isArray(parsed.cases)) {
        // newest live report wins, any live report beats the offline one
        if (!best || (parsed.generatedAt ?? '') > (best.report.generatedAt ?? '')) best = { report: parsed, file };
      }
    } catch {
      continue;
    }
  }
  return best;
}

const ratio = (v: number | null) => formatPct(v);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function Chip({ d }: { d: string | null }) {
  if (d === null) return <span className={`${styles.chip} ${styles.chipNone}`}>no answer</span>;
  const tone = styles[`chip${cap(d)}`] ?? '';
  return <span className={`${styles.chip} ${tone}`}>{d}</span>;
}

/** Marks the best value in a column (highest, or lowest when `lowIsGood`). */
function best(values: Array<number | null>, lowIsGood = false): Array<boolean> {
  const nums = values.filter((v): v is number => v !== null);
  if (nums.length < 2) return values.map(() => false);
  const target = lowIsGood ? Math.min(...nums) : Math.max(...nums);
  if (nums.every((n) => n === target)) return values.map(() => false);
  return values.map((v) => v === target);
}

type Row = { name: string; s: SystemSummary };

function Scoreboard({ rows }: { rows: Row[] }) {
  const cols: Array<{ label: string; get: (v: ViewSummary) => number | null; low?: boolean; fmt?: (n: number | null) => string }> = [
    { label: 'Decision accuracy', get: (v) => v.decisionAccuracy },
    { label: 'Cases fully right', get: (v) => v.caseAccuracy },
    { label: 'Exclude precision', get: (v) => v.exclude.precision },
    { label: 'Waste caught', get: (v) => v.wasteRecall.recall },
    { label: 'Harmful exclusions', get: (v) => v.harmfulExclusions.count, low: true, fmt: (n) => (n === null ? 'n/a' : String(n)) },
    { label: 'Qualified leads lost', get: (v) => v.collateral.lostLeads, low: true, fmt: (n) => (n === null ? 'n/a' : String(n)) },
    { label: 'Pairs both right', get: (v) => v.paired.accuracy },
    { label: 'Valid citations', get: (v) => v.citations.validRate },
    { label: 'Coverage', get: (v) => v.coverage },
  ];
  const marks = cols.map((c) => best(rows.map((r) => c.get(r.s.final)), c.low));
  return (
    <div className={styles.tableWrap}>
      <table>
        <caption className="sr-only">Final-view scores by system</caption>
        <thead>
          <tr>
            <th scope="col">System</th>
            {cols.map((c) => (
              <th key={c.label} scope="col">{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.name}>
              <th scope="row">{r.name}</th>
              {cols.map((c, j) => {
                const v = c.get(r.s.final);
                const text = c.fmt ? c.fmt(v) : ratio(v);
                return (
                  <td key={c.label} className="num">
                    {marks[j][i] ? <span className={styles.best}>{text}</span> : text}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Pair({ a, b, fmt }: { a: number | null; b: number | null; fmt: (n: number | null) => string }) {
  const changed = a !== b;
  return (
    <>
      {fmt(a)}
      <span className={styles.arrow}>→</span>
      <span className={changed ? styles.good : undefined}>{fmt(b)}</span>
    </>
  );
}

function RawVsFinal({ rows }: { rows: Row[] }) {
  const count = (n: number | null) => (n === null ? 'n/a' : String(n));
  const cents = (n: number | null) => (n === null ? 'n/a' : `$${(n / 100).toFixed(2)}`);
  return (
    <div className={styles.tableWrap}>
      <table>
        <caption className="sr-only">Raw output versus final output</caption>
        <thead>
          <tr>
            <th scope="col">System</th>
            <th scope="col">Guard</th>
            <th scope="col">Harmful exclusions (raw → final)</th>
            <th scope="col">Leads lost (raw → final)</th>
            <th scope="col">Ad spend lost (raw → final)</th>
            <th scope="col">Accuracy (raw → final)</th>
            <th scope="col">Prevented / introduced</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ name, s }) => {
            const guarded = name === 'spot';
            return (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td>{guarded ? 'Code guard on' : <span className={styles.muted}>none, raw is final</span>}</td>
                <td className="num"><Pair a={s.raw.harmfulExclusions.count} b={s.final.harmfulExclusions.count} fmt={count} /></td>
                <td className="num"><Pair a={s.raw.collateral.lostLeads} b={s.final.collateral.lostLeads} fmt={count} /></td>
                <td className="num"><Pair a={s.raw.collateral.lostCostCents} b={s.final.collateral.lostCostCents} fmt={cents} /></td>
                <td className="num"><Pair a={s.raw.decisionAccuracy} b={s.final.decisionAccuracy} fmt={ratio} /></td>
                <td className="num">
                  {s.delta.preventedHarmfulExclusions} / {s.delta.introducedHarmfulExclusions}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const SUPPORT_LABEL: Record<Support, string> = {
  verified: 'Verified from input',
  directional: 'Directionally compatible, not proven',
  unreviewed: 'Unreviewed',
  contradicted: 'Contradicted by input',
  unattributed: 'No guard code',
};

function interventionsOf(s: SystemSummary, cases: ReportCase[], name: string): { iv: InterventionSummary; derived: boolean } {
  if (s.interventions) return { iv: s.interventions, derived: false };
  return { iv: summarizeReportChanges(cases, name), derived: true };
}

function Interventions({ rows, cases, kinds }: { rows: Row[]; cases: ReportCase[]; kinds: Record<string, string> }) {
  const guarded = rows.filter((r) => kinds[r.name] === 'guarded-llm');
  if (guarded.length === 0) return <p className={styles.sub}>No system in this report has a guard that changed decisions.</p>;
  return (
    <>
      {guarded.map(({ name, s }) => {
        const { iv, derived } = interventionsOf(s, cases, name);
        const codes = Object.entries(iv.byCode).sort(([a], [b]) => a.localeCompare(b));
        return (
          <section key={name} aria-label={`Interventions for ${name}`}>
            <h3>{name}: {iv.changed} decision{iv.changed === 1 ? '' : 's'} changed by the guard</h3>
            <div className={styles.tableWrap}>
              <table>
                <caption className="sr-only">Outcome of guard changes for {name}</caption>
                <thead>
                  <tr>
                    <th scope="col">Support for the guard reason</th>
                    <th scope="col">Changes</th>
                    <th scope="col">Beneficial</th>
                    <th scope="col">Harmful</th>
                    <th scope="col">Wrong to wrong</th>
                  </tr>
                </thead>
                <tbody>
                  {SUPPORTS.map((k) => {
                    const t = iv.bySupport[k];
                    return (
                      <tr key={k}>
                        <th scope="row">{SUPPORT_LABEL[k]}</th>
                        <td className="num">{t.changes}</td>
                        <td className="num">{t.beneficial}</td>
                        <td className="num">{t.harmful > 0 ? <span className={styles.bad}>{t.harmful}</span> : t.harmful}</td>
                        <td className="num">{t.wrongToWrong}</td>
                      </tr>
                    );
                  })}
                  <tr>
                    <th scope="row">All changes</th>
                    <td className="num">{iv.changed}</td>
                    <td className="num">{iv.beneficial}</td>
                    <td className="num">{iv.harmful}</td>
                    <td className="num">{iv.wrongToWrong}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            {codes.length > 0 ? (
              <div className={styles.tableWrap}>
                <table>
                  <caption className="sr-only">Guard reason codes for {name}</caption>
                  <thead>
                    <tr>
                      <th scope="col">Reason code</th>
                      <th scope="col">Changes</th>
                      <th scope="col">Beneficial</th>
                      <th scope="col">Harmful</th>
                      <th scope="col">Wrong to wrong</th>
                      <th scope="col">Verified</th>
                      <th scope="col">Directional</th>
                      <th scope="col">Unreviewed</th>
                      <th scope="col">Contradicted</th>
                    </tr>
                  </thead>
                  <tbody>
                    {codes.map(([code, t]) => (
                      <tr key={code}>
                        <th scope="row">{code}</th>
                        <td className="num">{t.changes}</td>
                        <td className="num">{t.beneficial}</td>
                        <td className="num">{t.harmful}</td>
                        <td className="num">{t.wrongToWrong}</td>
                        <td className="num">{t.verified}</td>
                        <td className="num">{t.directional}</td>
                        <td className="num">{t.unreviewed}</td>
                        <td className="num">{t.contradicted}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            <p className={styles.sub}>
              {derived
                ? 'This report predates guard reason codes, so every change is unattributed. Counts are from the saved raw and final decisions.'
                : `${iv.attributedChanges} of ${iv.changed} changes carry a guard code${iv.orphanCodes > 0 ? `; ${iv.orphanCodes} code(s) named a query the guard did not change` : ''}.`}
            </p>
          </section>
        );
      })}
      <p className={styles.sub}>
        Beneficial: final matches the label and raw did not. Harmful: raw matched and final does not. Wrong to wrong: neither matches. Only <strong>verified</strong> means the case input confirms the guard&apos;s stated premise. A change whose outcome matches the label is not shown to be right for the right reason, and semantic codes stay unreviewed until someone checks the raw finding by hand.
      </p>
    </>
  );
}

type Miss = { caseId: string; category: string; queryId: string; text: string; expected: string; got: Array<string | null>; harmful: boolean };

function misses(cases: ReportCase[], system: string): Miss[] {
  const out: Miss[] = [];
  for (const c of cases) {
    for (const q of c.queries) {
      const runs = q.predictions[system] ?? [];
      const got = runs.map((r) => r.final);
      if (got.length === 0 || got.every((g) => g === q.expected)) continue;
      out.push({
        caseId: c.id,
        category: c.category,
        queryId: q.id,
        text: q.text,
        expected: q.expected,
        got,
        harmful: q.expected !== 'exclude' && got.includes('exclude'),
      });
    }
  }
  return out;
}

function Failures({ cases, rows }: { cases: ReportCase[]; rows: Row[] }) {
  return (
    <>
      {rows.map(({ name }) => {
        const list = misses(cases, name);
        const harmful = list.filter((m) => m.harmful).length;
        return (
          <details key={name} className={styles.details}>
            <summary>
              {name}: {list.length} queries missed
              {harmful > 0 ? <span className={styles.bad}> · {harmful} harmful exclusion{harmful === 1 ? '' : 's'}</span> : null}
            </summary>
            <div className={styles.tableWrap}>
              <table>
                <caption className="sr-only">Missed queries for {name}</caption>
                <thead>
                  <tr>
                    <th scope="col">Case</th>
                    <th scope="col">Category</th>
                    <th scope="col">Search query</th>
                    <th scope="col">Expected</th>
                    <th scope="col">Answered</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((m) => (
                    <tr key={`${m.caseId}-${m.queryId}`}>
                      <td>{m.caseId}</td>
                      <td>{m.category}</td>
                      <td>{m.text}</td>
                      <td><Chip d={m.expected} /></td>
                      <td>
                        {m.got.map((g, i) => (
                          <span key={i}> <Chip d={g} /></span>
                        ))}
                        {m.harmful ? <span className={styles.bad}> harm</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        );
      })}
    </>
  );
}

function caseCorrect(c: ReportCase, system: string): boolean {
  return c.queries.every((q) => {
    const runs = q.predictions[system] ?? [];
    return runs.length > 0 && runs.every((r) => r.final === q.expected);
  });
}

function ContextPairs({ cases, rows }: { cases: ReportCase[]; rows: Row[] }) {
  const groups = new Map<string, ReportCase[]>();
  for (const c of cases) if (c.pairId) groups.set(c.pairId, [...(groups.get(c.pairId) ?? []), c]);
  const pairs = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }));
  if (pairs.length === 0) return <p className={styles.sub}>No pairs in this report.</p>;
  return (
    <div className={styles.pairs}>
      {pairs.map(([id, members]) => (
        <section key={id} className={styles.pair} aria-label={`Pair ${id}`}>
          <h3>
            <span>Pair {id}</span>
            <span className={`${styles.chip}`}>{members[0].category}</span>
          </h3>
          <ul>
            {rows.map(({ name }) => {
              const marks = members.map((m) => caseCorrect(m, name));
              const both = marks.every(Boolean);
              return (
                <li key={name}>
                  <span>{name}</span>
                  <span className={both ? styles.good : marks.some(Boolean) ? undefined : styles.bad}>
                    {members.map((m, i) => `${m.id} ${marks[i] ? '✓' : '✗'}`).join('  ')}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

function CostTiming({ rows, report }: { rows: Row[]; report: IntentReport }) {
  return (
    <>
      <div className={styles.tableWrap}>
        <table>
          <caption className="sr-only">Cost and latency by system</caption>
          <thead>
            <tr>
              <th scope="col">System</th>
              <th scope="col">Runs</th>
              <th scope="col">Total cost</th>
              <th scope="col">Mean cost per run</th>
              <th scope="col">Median latency</th>
              <th scope="col">p95 latency</th>
              <th scope="col">Failed runs</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ name, s }) => {
              const kind = report.systems.find((x) => x.name === name)?.kind;
              const offline = kind === 'baseline';
              return (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  <td className="num">{s.telemetry.runs}</td>
                  <td className="num">{offline ? <span className={styles.muted}>offline</span> : formatUsd(s.telemetry.totalCostUsd)}</td>
                  <td className="num">{offline ? <span className={styles.muted}>offline</span> : formatUsd(s.telemetry.meanCostUsd)}</td>
                  <td className="num">{offline ? <span className={styles.muted}>offline</span> : formatMs(s.telemetry.p50LatencyMs)}</td>
                  <td className="num">{offline ? <span className={styles.muted}>offline</span> : formatMs(s.telemetry.p95LatencyMs)}</td>
                  <td className="num">{s.final.failedRuns}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {report.live ? (
        <p className={styles.sub}>
          Spend {formatUsd(report.spend.spentUsd)} of a {formatUsd(report.spend.capUsd)} cap
          {report.spend.capHit ? ', cap reached and remaining calls skipped' : ''}.
        </p>
      ) : (
        <p className={styles.sub}>
          Offline baselines call no model, so cost and latency are reported as offline rather than zero. Run the live command above to fill in the model rows.
        </p>
      )}
    </>
  );
}

export default function EvalsPage() {
  const loaded = loadReport();
  if (!loaded) {
    return (
      <div className={styles.root}>
        <h1>Intent evals</h1>
        <div className={styles.empty}>
          <p>No saved dev report found.</p>
          <code className={styles.command}>npx tsx eval/intent/cli.ts</code>
        </div>
      </div>
    );
  }

  const { report, file } = loaded;
  const rows: Row[] = Object.entries(report.summary.systems).map(([name, s]) => ({ name, s }));
  const order = report.systems.map((s) => s.name);
  rows.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  const cases = report.cases ?? [];
  const llm = rows.filter((r) => report.systems.find((s) => s.name === r.name)?.kind !== 'baseline');

  return (
    <div className={styles.root}>
      <h1>Intent audit: dev comparison</h1>
      <p className={styles.lede}>
        For every search query, does the system choose the right action: exclude it, keep it, flag an ad or page mismatch, ask a question, or wait for more data?
        Excluding a query that should not be excluded costs real leads, so those harms are counted separately.
      </p>

      <div className={styles.callout} role="note">
        <strong>Read these numbers with care.</strong>
        <ul>
          {report.limitations.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </div>

      <ul className={styles.meta}>
        <li><span>Suite</span>dev, {report.caseCount} cases</li>
        <li><span>Mode</span>{report.live ? `live, ${report.model}` : 'offline baselines only'}</li>
        <li><span>Runs per case</span>{report.runs}</li>
        <li><span>Benchmark hash</span><code>{report.benchmarkSha256.slice(0, 12)}</code></li>
        <li><span>Report</span><code>{file}</code></li>
        {report.generatedAt ? <li><span>Generated</span>{report.generatedAt}</li> : null}
      </ul>

      <h2>Scoreboard</h2>
      <p className={styles.sub}>
        Final output, pooled over all dev cases. Highlighted is the best system in each column. {report.systems.length > 0 ? report.systems.map((s) => `${s.name}: ${s.description}`).join(' ') : ''}
      </p>
      <Scoreboard rows={rows} />

      <h2>Raw output versus final output</h2>
      <p className={styles.sub}>
        “Raw” is what the system first produced. “Final” is what would reach the account after safeguards. Only <strong>spot</strong> has a code guard; for every other system raw is final.
        {llm.length === 0 ? ' This report has no model runs yet, so no guard effect is shown.' : ''}
      </p>
      <RawVsFinal rows={rows} />

      <h2>What the guard changed</h2>
      <p className={styles.sub}>
        Each decision the code guard altered between raw and final, split by whether the change helped, hurt, or left a wrong answer wrong, and by how well the guard&apos;s own reason holds up.
      </p>
      <Interventions rows={rows} cases={cases} kinds={Object.fromEntries(report.systems.map((x) => [x.name, x.kind]))} />

      <h2>Failures</h2>
      <p className={styles.sub}>Queries where the final answer differed from the expected label in at least one run.</p>
      <Failures cases={cases} rows={rows} />

      <h2>Context pairs</h2>
      <p className={styles.sub}>
        Paired cases share queries, ads and pages and differ only in business facts or only in the ad or page, so the right answer changes. A system that answers both the same way is ignoring the difference.
      </p>
      <ContextPairs cases={cases} rows={rows} />

      <h2>Cost and timing</h2>
      <CostTiming rows={rows} report={report} />

      <h2>Reproduce</h2>
      <code className={styles.command}>{report.command}</code>
      <p className={styles.sub}>
        Live dev run (spends money, needs a real provider key, stops at the cost cap):
      </p>
      <code className={styles.command}>npx tsx eval/intent/cli.ts --live --runs 3 --model openai/gpt-4o-mini --cost-cap 1</code>
      <p className={styles.footer}>Saved from {file}. This page reads the saved report and never calls a model.</p>
    </div>
  );
}
