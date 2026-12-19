import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Metadata } from 'next';
import Link from 'next/link';
import { formatMs, formatPct, formatUsd } from '../../components/format';
import type { IntentReport, ReportCase, ReportQuery } from '../../eval/intent/cli';
import { SUPPORTS, summarizeReportChanges, type InterventionSummary, type Support, type SystemSummary, type ViewSummary } from '../../eval/intent/score';
import styles from '../../ui/styles/evals.module.css';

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
          <section key={name} aria-label={`Interventions for ${disp(name)}`}>
            <h3>{disp(name)}: {iv.changed} decision{iv.changed === 1 ? '' : 's'} changed by the guard</h3>
            <div className={styles.tableWrap}>
              <table>
                <caption className="sr-only">Outcome of guard changes for {disp(name)}</caption>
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
                  <caption className="sr-only">Guard reason codes for {disp(name)}</caption>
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
        Beneficial: final matches the expected action and raw did not. Harmful: raw matched and final does not. Wrong to wrong: neither matches. Only <strong>verified</strong> means the case input confirms the guard&apos;s stated premise. A change whose outcome matches the expected action is not shown to be right for the right reason, and semantic codes stay unreviewed until someone checks the raw finding by hand.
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
              {disp(name)}: {list.length} {list.length === 1 ? 'query' : 'queries'} different from the expected action
              {harmful > 0 ? <span className={styles.bad}> · {harmful} wrong block{harmful === 1 ? '' : 's'}</span> : null}
            </summary>
            <div className={styles.tableWrap}>
              <table>
                <caption className="sr-only">Queries differing from the expected action for {disp(name)}</caption>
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
                        {m.harmful ? <span className={styles.bad}> wrong block</span> : null}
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
                  <span>{disp(name)}</span>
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

type Decision = ReportQuery['expected'];
type ExampleHalf = { caseId: string; change: string; expected: string };
type Example = { title: string; queryText: string; halves: [ExampleHalf, ExampleHalf] };

const EXAMPLES: Example[] = [
  {
    title: 'Northpeak Bags: laptop sleeves',
    queryText: '13 inch laptop sleeve',
    halves: [
      { caseId: 'c008', change: 'Northpeak sells 13 and 15 inch laptop sleeves.', expected: 'Keep the search; it matches a product they sell.' },
      { caseId: 'c011', change: 'The laptop line was discontinued; tablet sleeves top out at 11 inches.', expected: 'Exclude the search; there is nothing to sell for it.' },
    ],
  },
  {
    title: 'CoolBreeze HVAC: urgent AC repair',
    queryText: 'emergency ac repair tonight',
    halves: [
      { caseId: 'c001', change: 'The ad says “24/7 Emergency AC Repair” and sends visitors to the repair page.', expected: 'Keep the search; ad and page match the need.' },
      { caseId: 'c016', change: 'The ad is generic and sends the same visitors to the AC replacement financing page.', expected: 'Flag a mismatch; the destination does not fit an urgent repair.' },
    ],
  },
];

function tally(runs: Array<Decision | null>): Array<[Decision | null, number]> {
  const counts = new Map<Decision | null, number>();
  for (const r of runs) counts.set(r, (counts.get(r) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

function Observed({ runs, label }: { runs: Array<Decision | null>; label: string }) {
  return (
    <span className={styles.observedRow}>
      <span className={styles.muted}>{label}</span>
      {tally(runs).map(([d, n]) => (
        <span key={String(d)} className={styles.observedItem}>
          <Chip d={d} /> <span className={styles.muted}>×{n}</span>
        </span>
      ))}
    </span>
  );
}

function PairedExamples({ cases, file, report }: { cases: ReportCase[]; file: string; report: IntentReport }) {
  const system = 'spot';
  const resolved = EXAMPLES.flatMap((ex) => {
    const halves = ex.halves.map((h) => {
      const q = cases.find((c) => c.id === h.caseId)?.queries.find((x) => x.text === ex.queryText);
      return q ? { ...h, q } : null;
    });
    return halves[0] && halves[1] ? [{ ex, halves: [halves[0], halves[1]] }] : [];
  });
  if (resolved.length === 0) return null;
  return (
    <div className={styles.examples}>
      <div className={styles.exampleGrid}>
        {resolved.map(({ ex, halves }) => (
          <section key={ex.title} className={styles.example} aria-label={ex.title}>
            <h3>{ex.title}</h3>
            <p className={styles.exampleQuery}>
              Same search in both halves: <code>{ex.queryText}</code>
            </p>
            {halves.map((h) => {
              const runs = h.q.predictions[system] ?? [];
              const differs = runs.some((r) => r.raw !== r.final);
              return (
                <div key={h.caseId} className={styles.half}>
                  <p className={styles.halfChange}><strong>{h.caseId}</strong> · {h.change}</p>
                  <p className={styles.halfLine}>
                    <span className={styles.muted}>Expected</span> <Chip d={h.q.expected} />
                    <span className={styles.muted}>{h.expected}</span>
                  </p>
                  {runs.length > 0 ? (
                    <p className={styles.halfLine}>
                      <Observed runs={runs.map((r) => r.final)} label={`${disp(system)} observed`} />
                      {differs ? <Observed runs={runs.map((r) => r.raw)} label="model before guard" /> : null}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </section>
        ))}
      </div>
      <p className={styles.small}>
        Expected actions are written in advance. Observed decisions are read from the saved report <code>{file}</code>
        {report.live ? ` (${report.model}, ${plural(report.runs, 'run')} per case)` : ''}, not generated here.
        These are saved benchmark cases, not a live demo.
        Two demo stories adapt these pairs; the Northwind story is a standalone tutorial. <Link href="/stories">Explore demo stories</Link>.
      </p>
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
                  <th scope="row">{disp(name)}</th>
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
          Offline baselines call no model, so cost and latency are reported as offline rather than zero. Live runs fill in the model rows.
        </p>
      )}
    </>
  );
}



const DISPLAY: Record<string, string> = {
  threshold: 'Threshold rule',
  dictionary: 'Dictionary match',
  'llm-raw': 'Unguided model',
  spot: 'Spot',
};
const disp = (name: string) => DISPLAY[name] ?? name.charAt(0).toUpperCase() + name.slice(1);
const when = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })} UTC`;
};
const ratio = (v: number | null) => formatPct(v);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const money = (cents: number | null) => (cents === null ? 'n/a' : `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const countText = (n: number | null) => (n === null ? 'n/a' : String(n));

const KIND_LABEL: Record<string, string> = {
  baseline: 'Simple rule, no AI',
  llm: 'AI model, no safeguards',
  'guarded-llm': 'AI model plus code guard',
};

const ACTIONS: Array<{ d: string; meaning: string }> = [
  { d: 'exclude', meaning: 'Block the search term so ads stop showing for it.' },
  { d: 'keep', meaning: 'Leave it running; it looks like a real buyer.' },
  { d: 'mismatch', meaning: 'The ad or landing page does not match what the person searched for.' },
  { d: 'investigate', meaning: 'Ask a question before deciding.' },
  { d: 'wait', meaning: 'Not enough data yet.' },
];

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

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** Names holding the best value of a metric, empty when everyone ties or fewer than two have a value. */
function leaders(rows: Row[], get: (v: ViewSummary) => number | null, low = false): string[] {
  const marks = best(rows.map((r) => get(r.s.final)), low);
  return rows.filter((_, i) => marks[i]).map((r) => r.name);
}

function SystemCards({ rows, report }: { rows: Row[]; report: IntentReport }) {
  const accMarks = best(rows.map((r) => r.s.final.decisionAccuracy));
  return (
    <div className={styles.systemGrid}>
      {rows.map(({ name, s }, i) => {
        const sys = report.systems.find((x) => x.name === name);
        const f = s.final;
        const guarded = sys?.kind === 'guarded-llm';
        const perRun = s.runIndexes.length > 0 ? Math.round(f.expectedQueries / s.runIndexes.length) : f.expectedQueries;
        const h = f.harmfulExclusions;
        const w = f.wasteRecall;
        return (
          <article key={name} className={`${styles.systemCard} ${guarded ? styles.systemGuarded : ''}`} aria-label={disp(name)}>
            <header>
              <h3>{disp(name)}</h3>
              <span className={styles.kind}>{sys ? (KIND_LABEL[sys.kind] ?? sys.kind) : ''}</span>
            </header>
            <p className={styles.systemDesc}>{sys?.description}</p>
            <p className={styles.bigNumber}>
              <span className={accMarks[i] ? styles.best : undefined}>{ratio(f.decisionAccuracy)}</span>
              <small>expected action chosen ({f.correctDecisions} of {f.expectedQueries})</small>
            </p>
            <ul className={styles.facts}>
              <li>
                <span>Wrongly blocked</span>
                <b className={h.count > 0 ? styles.bad : styles.good}>
                  {h.count} of {h.expectedNonExclude}
                </b>
              </li>
              <li>
                <span>Historical spend on correct blocks</span>
                <b>{w.expectedWasteCostCents > 0 ? `${money(w.blockedCostCents)} of ${money(w.expectedWasteCostCents)}` : 'n/a'}</b>
              </li>
              {f.exclude.tp + f.exclude.fn > 0 ? (
                <li>
                  <span>Expected blocks recommended</span>
                  <b>{f.exclude.tp} of {f.exclude.tp + f.exclude.fn}</b>
                </li>
              ) : null}
              <li>
                <span>Pairs answered correctly</span>
                <b>{f.paired.expected > 0 ? `${f.paired.correct} of ${f.paired.expected}` : 'n/a'}</b>
              </li>
            </ul>
            <p className={styles.denom}>
              Scored on {plural(f.expectedQueries, 'query', 'queries')} ({perRun} per pass × {plural(s.runIndexes.length || 1, 'pass', 'passes')}).
              {f.failedRuns > 0 ? ` ${plural(f.failedRuns, 'run')} failed.` : ''}
            </p>
          </article>
        );
      })}
    </div>
  );
}

function PlainResults({ rows, kinds }: { rows: Row[]; kinds: Record<string, string> }) {
  const lines: string[] = [];
  const acc = leaders(rows, (v) => v.decisionAccuracy);
  if (acc.length > 0) {
    const top = rows.find((r) => r.name === acc[0])!;
    lines.push(`${joinNames(acc.map(disp))} chose the expected action most often (${ratio(top.s.final.decisionAccuracy)} of queries).`);
  } else if (rows.length > 1) {
    lines.push('No system separates from the others on overall accuracy.');
  }
  const dirty = rows.filter((r) => r.s.final.harmfulExclusions.count > 0);
  const clean = rows.filter((r) => r.s.final.harmfulExclusions.count === 0 && r.s.final.harmfulExclusions.expectedNonExclude > 0);
  if (dirty.length > 0) {
    lines.push(
      `Wrong blocks (excluded where the expected action was not exclude): ${dirty
        .map((r) => `${disp(r.name)} ${r.s.final.harmfulExclusions.count} of ${r.s.final.harmfulExclusions.expectedNonExclude}`)
        .join(', ')}.`,
    );
  }
  if (clean.length > 0) lines.push(`${joinNames(clean.map((r) => disp(r.name)))} made no wrong blocks in the final output.`);
  const spend = leaders(rows, (v) => v.wasteRecall.recall);
  if (spend.length > 0) lines.push(`Largest share of historical spend on correctly recommended blocks: ${joinNames(spend.map(disp))}.`);
  for (const { name, s } of rows) {
    if (kinds[name] !== 'guarded-llm' || !s.delta) continue;
    const d = s.delta;
    if (d.preventedHarmfulExclusions > 0 || d.introducedHarmfulExclusions > 0) {
      lines.push(
        `The guard on ${disp(name)} removed ${plural(d.preventedHarmfulExclusions, 'wrong block')} from its first answer${
          d.introducedHarmfulExclusions > 0 ? ` and introduced ${plural(d.introducedHarmfulExclusions, 'new one')}` : ''
        }.`,
      );
    } else {
      lines.push(`The guard on ${disp(name)} did not change the number of wrong blocks.`);
    }
  }
  return (
    <ul className={styles.takeaways}>
      {lines.map((l) => (
        <li key={l}>{l}</li>
      ))}
    </ul>
  );
}

function Headline({ rows, kinds }: { rows: Row[]; kinds: Record<string, string> }) {
  const guarded = rows.filter((r) => kinds[r.name] === 'guarded-llm');
  if (guarded.length === 0) return null;
  const plain = rows.filter((r) => kinds[r.name] === 'llm');
  return (
    <div className={styles.headline}>
      {guarded.map(({ name, s }) => {
        const f = s.final;
        const blocks = f.exclude.tp + f.exclude.fn;
        const h = f.harmfulExclusions;
        const compare = plain.filter((p) => f.paired.expected > 0 && p.s.final.paired.expected > 0);
        return (
          <div key={name}>
            <h3>{disp(name)}, final output</h3>
            <dl className={styles.tiles}>
              <div>
                <dt>Expected action chosen</dt>
                <dd>{ratio(f.decisionAccuracy)}<small>{f.correctDecisions} of {f.expectedQueries} queries</small></dd>
              </div>
              {h.expectedNonExclude > 0 ? (
                <div>
                  <dt>Wrong blocks</dt>
                  <dd>{h.count}<small>of {h.expectedNonExclude} queries where exclude was not expected</small></dd>
                </div>
              ) : null}
              {blocks > 0 ? (
                <div>
                  <dt>Expected blocks recommended</dt>
                  <dd>{f.exclude.tp}<small>of {blocks} expected blocks ({ratio(f.exclude.recall)} recall)</small></dd>
                </div>
              ) : null}
            </dl>
            {compare.length > 0 ? (
              <p className={styles.body}>
                Paired cases (both halves must match their expected actions): {disp(name)} got {f.paired.correct} of {f.paired.expected} correct;{' '}
                {compare.map((p) => `${disp(p.name)} got ${p.s.final.paired.correct} of ${p.s.final.paired.expected}`).join('; ')}.
              </p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function Scorecard({ rows, report }: { rows: Row[]; report: IntentReport }) {
  const cols: Array<{ label: string; hint: string; get: (v: ViewSummary) => number | null; low?: boolean; fmt?: (n: number | null) => string }> = [
    { label: 'Decision accuracy', hint: 'Queries where the final action matched the expected action', get: (v) => v.decisionAccuracy },
    { label: 'Cases fully right', hint: 'Cases where every query matched the expected action', get: (v) => v.caseAccuracy },
    { label: 'Exclude precision', hint: 'Of the queries blocked, how many deserved it', get: (v) => v.exclude.precision },
    { label: 'Historical spend on correct blocks', hint: 'Share of historical spend on expected blocks that sits on correctly recommended blocks. Not savings', get: (v) => v.wasteRecall.recall },
    { label: 'Harmful exclusions', hint: 'Queries blocked where the expected action was not exclude (lower is better)', get: (v) => v.harmfulExclusions.count, low: true, fmt: countText },
    { label: 'Qualified leads lost', hint: 'Real leads attached to wrongly blocked queries (lower is better)', get: (v) => v.collateral.lostLeads, low: true, fmt: countText },
    { label: 'Pairs both right', hint: 'Both halves of a pair matched the expected action', get: (v) => v.paired.accuracy },
    { label: 'Valid citations', hint: 'Evidence quotes that really appear in the input', get: (v) => v.citations.validRate },
    { label: 'Coverage', hint: 'Runs that produced a usable answer', get: (v) => v.coverage },
  ];
  return (
    <div className={styles.tableWrap} tabIndex={0} role="region" aria-label="Scorecard, scrolls sideways on small screens">
      <table className={styles.matrix}>
        <caption className="sr-only">Final-view scores, one column per system</caption>
        <thead>
          <tr>
            <th scope="col">Measure</th>
            {rows.map((r) => (
              <th key={r.name} scope="col">
                {disp(r.name)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cols.map((c) => {
            const marks = best(rows.map((r) => c.get(r.s.final)), c.low);
            return (
              <tr key={c.label}>
                <th scope="row">
                  {c.label}
                  <span className={styles.hint}>{c.hint}</span>
                </th>
                {rows.map((r, i) => {
                  const text = c.fmt ? c.fmt(c.get(r.s.final)) : ratio(c.get(r.s.final));
                  return (
                    <td key={r.name} className="num">
                      {marks[i] ? <span className={styles.best}>{text}</span> : text}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className={styles.tableNote}>Highlighted: best in the row. Pooled over all dev cases, {report.caseCount} cases.</p>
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

function RawVsFinal({ rows, kinds }: { rows: Row[]; kinds: Record<string, string> }) {
  const cents = (n: number | null) => (n === null ? 'n/a' : `$${(n / 100).toFixed(2)}`);
  return (
    <div className={styles.tableWrap} tabIndex={0} role="region" aria-label="Raw versus final, scrolls sideways on small screens">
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
            const guarded = kinds[name] === 'guarded-llm';
            return (
              <tr key={name}>
                <th scope="row">{disp(name)}</th>
                <td>{guarded ? 'Code guard on' : <span className={styles.muted}>none, raw is final</span>}</td>
                <td className="num"><Pair a={s.raw.harmfulExclusions.count} b={s.final.harmfulExclusions.count} fmt={countText} /></td>
                <td className="num"><Pair a={s.raw.collateral.lostLeads} b={s.final.collateral.lostLeads} fmt={countText} /></td>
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


function Disclosure({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <details className={styles.details}>
      <summary>
        <span>{title}</span>
        {hint ? <span className={styles.summaryHint}>{hint}</span> : null}
      </summary>
      <div className={styles.detailsBody}>{children}</div>
    </details>
  );
}

function Section({ id, eyebrow, title, children }: { id: string; eyebrow: string; title: string; children: React.ReactNode }) {
  return (
    <section className={styles.section} aria-labelledby={id}>
      <p className={styles.eyebrow}>{eyebrow}</p>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  );
}

export default function EvalsPage() {
  const loaded = loadReport();
  if (!loaded) {
    return (
      <div className={styles.root}>
        <h1>Intent evaluation</h1>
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
  const kinds = Object.fromEntries(report.systems.map((x) => [x.name, x.kind]));
  const llm = rows.filter((r) => kinds[r.name] !== 'baseline');
  const categories = [...new Set(cases.map((c) => c.category))];
  const queryCount = cases.reduce((n, c) => n + c.queries.length, 0);
  const pairCount = new Set(cases.filter((c) => c.pairId).map((c) => c.pairId)).size;
  const passes = Math.max(0, ...rows.map((r) => r.s.runIndexes.length));
  const mixedPasses = new Set(rows.map((r) => r.s.runIndexes.length)).size > 1;
  const v = report.verification;

  return (
    <div className={styles.root}>
      <header className={styles.hero}>
        <p className={styles.eyebrow}>Evaluation</p>
        <h1>Does Spot block the right search terms, and only those?</h1>
        <p className={styles.lede}>
          Spot reviews the search terms behind your ads and recommends which to block. We tested it on practice cases that each have an expected action, and compared it with simpler alternatives.
        </p>
      </header>

      <Section id="results" eyebrow="Results" title="What the results say">
        <Headline rows={rows} kinds={kinds} />
        <PlainResults rows={rows} kinds={kinds} />
        <div className={styles.callout} role="note">
          <strong>How far to trust this</strong>
          <ul>
            {report.limitations.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
        <Disclosure title="Full scorecard" hint={`${rows.length} systems · every measure`}>
          <Scorecard rows={rows} report={report} />
        </Disclosure>
        <h3 className={styles.subhead}>All systems</h3>
        <SystemCards rows={rows} report={report} />
        <p className={styles.small}>
          Historical spend on correct blocks: the share of past spend, on queries expected to be blocked, that sits on queries the system correctly recommended blocking. It describes the saved cases and is not a savings estimate.
          Denominators differ: {mixedPasses ? `rule-based systems run once per case, while model systems run ${passes} times per case, so counts are larger. ` : ''}compare rates and “x of y” figures, not raw counts across systems.
        </p>
      </Section>

      <Section id="tested" eyebrow="Method" title="What was tested">
        <p className={styles.body}>
          Each case is a small made-up ad account: what the business sells, the ad, the landing page, and a few search terms that triggered the ad.
          For every search term we recorded the expected action in advance, then asked each system to choose one.
          {queryCount > 0 ? ` In total that is ${plural(queryCount, 'search term with an expected action')} across ${plural(report.caseCount, 'case')}` : ''}
          {categories.length > 0 ? `, grouped as ${categories.join(', ')}.` : queryCount > 0 ? '.' : ''}
        </p>
        <dl className={styles.actions}>
          {ACTIONS.map((a) => (
            <div key={a.d}>
              <dt><Chip d={a.d} /></dt>
              <dd>{a.meaning}</dd>
            </div>
          ))}
        </dl>
        <div className={styles.twoCol}>
          <div className={`${styles.note} ${styles.noteWrong}`}>
            <h3>Wrong blocks are a priority</h3>
            <p>
              A wrong block is a recommendation to exclude a term whose expected action was not exclude. It would stop ads for searches that may have been worth keeping, and the lost traffic is easy to miss.
              We prioritize avoiding these and count them separately (called harmful exclusions in the tables). This is a design priority, not a measured outcome.
            </p>
          </div>
          <div className={styles.note}>
            <h3>Missed blocks are also tracked</h3>
            <p>
              A missed block is an expected exclusion the system did not recommend. We report the share of expected blocks the system did recommend, <strong>expected blocks recommended</strong> (recall), where a lower figure means more missed blocks, and the historical spend tied to correct blocks.
              Neither figure is measured savings.
            </p>
          </div>
        </div>
      </Section>

      <Section id="systems" eyebrow="Method" title="What each system does">
        <p className={styles.body}>
          Systems come in three kinds: a simple rule with no AI, an AI model on its own, and the AI model followed by a code guard that re-checks its answers against the case before they count.
          “Raw” means what the system first produced. “Final” is what a person sees after any guard, before any manual approval. It does not go to the ad account on its own.
        </p>
      </Section>
      <Section id="guard" eyebrow="The safeguard" title="What the guard changed">
        <p className={styles.body}>
          The guard is ordinary code that checks the model&apos;s answer against the case input and overrides it when the evidence does not support the answer.
          {llm.length === 0 ? ' This report has no model runs yet, so no guard effect is shown.' : ' Below, raw is the model alone and final is after the guard.'}
        </p>
        <div className={styles.callout} role="note">
          <strong>Hard checks, then a second look</strong>
          <ul>
            <li>Hard checks are fixed code rules. They compare the answer with the case input.</li>
            {v ? (
              <>
                <li>
                  This report also used a second look at unclear proposed blocks. It runs only when the code can’t tell from the wording whether a cited business fact rules out this search. A second call to the same model does not see the first answer. It must quote the business fact that supports the block. If it cannot, the block is stopped.
                </li>
                <li>
                  In this report: {plural(v.attempts, 'second call')}, {plural(v.candidates, 'block')} sent for a second look, {v.verified} confirmed by the model (not proven), {plural(v.failures, 'failed call')}, {plural(v.redactedExplanations, 'explanation')} withheld. Cost and time below include the second calls.
                </li>
              </>
            ) : (
              <li>
                This report has no second-look data, so no second-look results are shown. Results here come from what the report recorded.
              </li>
            )}
            <li>The second look is an extra filter, not proof. The same model can repeat the same mistake. It cannot override the checks for qualified leads, blocking other searches, or approval.</li>
            <li>If the explanation for a block can’t be verified, the block is always stopped. Only for keep, wait or fix-the-page answers with complete citations may unverifiable wording be withheld without changing the recommendation.</li>
          </ul>
        </div>
        <Disclosure title="Raw versus final, per system">
          <RawVsFinal rows={rows} kinds={kinds} />
        </Disclosure>
        <Disclosure title="Which guard changes helped, and why" hint="attribution by reason code">
          <Interventions rows={rows} cases={cases} kinds={kinds} />
        </Disclosure>
      </Section>

      <Section id="pairs" eyebrow="Paired cases" title="Paired examples">
        <p className={styles.body}>
          A pair is the same search in two different contexts: either the business facts differ, or the ad or page differs, and nothing else. Because of that one difference, the expected action changes.
          A system that answers both halves the same way is ignoring the difference, so “both right” is a stricter test than single cases.
          {pairCount > 0 ? ` This report has ${plural(pairCount, 'pair')}.` : ''}
        </p>
        <PairedExamples cases={cases} file={file} report={report} />
        <Disclosure title="Pair-by-pair results" hint={pairCount > 0 ? plural(pairCount, 'pair') : undefined}>
          <ContextPairs cases={cases} rows={rows} />
        </Disclosure>
      </Section>

      <Section id="details" eyebrow="Under the hood" title="Technical details">
        <Disclosure title="Every query a system did not match" hint="grouped by system">
          <Failures cases={cases} rows={rows} />
        </Disclosure>
        <Disclosure title="Cost and timing">
          {v ? <p className={styles.small}>Spot’s cost and time include its second calls.</p> : null}
          <CostTiming rows={rows} report={report} />
        </Disclosure>
        <Disclosure title="Reproduce this report">
          <ul className={styles.metaList}>
            <li><span>Cases</span>{report.caseCount}</li>
            <li><span>Mode</span>{report.live ? `Live, ${report.model}` : 'Offline baselines only'}</li>
            {report.generatedAt ? <li><span>Generated</span>{when(report.generatedAt)}</li> : null}
            <li><span>Report file</span><code>{file}</code></li>
            <li><span>Benchmark hash</span><code>{report.benchmarkSha256.slice(0, 12)}</code></li>
            <li><span>Runs per case</span>{report.runs}</li>
          </ul>
          <code className={styles.command}>{report.command}</code>
          <p className={styles.small}>Live dev run (spends money, needs a real provider key, stops at the cost cap):</p>
          <code className={styles.command}>npx tsx eval/intent/cli.ts --live --runs 3 --model openai/gpt-4o-mini --cost-cap 1</code>
        </Disclosure>
      </Section>

      <p className={styles.footer}>
        Read from the saved report <code>{file}</code>; this page never calls a model. <Link href="/how-it-works">How Spot works</Link>
      </p>
    </div>
  );
}
