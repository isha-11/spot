import type { Metadata } from 'next';
import Link from 'next/link';
import { BehaviorGrid } from '../../components/BehaviorGrid';
import { FailureTrace } from '../../components/FailureTrace';
import { ExternalLink, SourceLink } from '../../components/SourceLink';
import { REPO_URL, SOURCE, sourceUrl } from '../../lib/source';
import { AuthorCard } from '../../components/AuthorCard';
import { ESCI, buildBehaviors, buildTrace } from '../../components/evals-data';
import { EvaluationTrace } from '../../components/EvaluationTrace';
import { buildSealed } from '../../components/sealed-data';
import report from '../../eval/intent/results/dev-live-verified.json';
import styles from '../../ui/styles/evals.module.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Evaluations · Spot' };

const sys = report.summary.systems;
const COLUMNS = [
  { key: 'llm-raw', name: 'Unguided model', sub: 'Plain prompt', stats: sys['llm-raw'].final },
  { key: 'raw', name: 'Guided model', sub: "Spot's prompt, before safeguards", stats: sys.spot.raw },
  { key: 'final', name: 'Spot', sub: 'Guided, plus code checks and a verifier', stats: sys.spot.final },
] as const;

const pct = (n: number, d = 1) => `${(n * 100).toFixed(d)}%`;
const esciPct = (c: { k: number; n: number }) => `${((c.k / c.n) * 100).toFixed(1)}%`;
const totalQueries = report.cases.reduce((n, c) => n + c.queries.length, 0);
const [unguided, guided, spot] = COLUMNS.map((c) => c.stats);

const STAGES = [
  { title: 'Labeled cases', text: 'Expected action fixed before any run. The case set is hashed into every report.', path: 'cases' as const },
  { title: 'Runner', text: 'Runs every case for every system, three times. Prices each call before sending it and stops at the cost cap.', path: 'runner' as const },
  { title: 'Systems', text: '', path: null },
  { title: 'Scoring', text: 'Plain code compares each answer with the label. No model grades a model.', path: 'score' as const },
  { title: 'Report and traces', text: 'One JSON report per run plus every request and response for offline review.', path: 'results' as const },
];

const DECISIONS = [
  ['Labels first', 'Every score compares against an answer written before inference.'],
  ['Three runs per case', 'One run hides variance. Three show when the same input gets different answers.'],
  ['Before and after the safeguards', 'Each change the safeguards make is counted as helped, hurt, or wrong either way, so a regression points to one component.'],
  ['A sealed set that runs once', '14 cases were held back from development. They have now been run once, and a lock file stops a second run.'],
  ['A spend cap', 'The runner refuses unpriced models and stops before a call would cross the cap.'],
];

const AGENT_METRICS = [
  ['Precision and recall', 'Were the proposed changes right, and were the required ones made?'],
  ['Trap pass rate', 'Per trap category, did the agent avoid the bad change?'],
  ['Evidence accuracy', 'Do the cited numbers match the account data?'],
  ['Consistency', 'Do repeated runs give the same proposals?'],
  ['Judge score', 'A model grades the explanation. Agreement with hand labels is reported once labels are added.'],
  ['Cost and latency', 'Per run, against a spend cap.'],
];

const ESCI_ROWS = [
  ['Accuracy on exact and irrelevant rows', 'accuracy'],
  ['Wrong blocks on exact matches', 'wrongBlocks'],
  ['Irrelevant rows blocked', 'irrelevantBlocked'],
] as const;

const LIMITS = [
  'Products are framed as single-product shops and the model sees the title only.',
  'This is the ESCI training split, which may appear in model pretraining data.',
  'Exact and irrelevant map to keep and block. Substitute and complement rows are reported but not scored.',
  'With 125 rows per label, confidence intervals are wide.',
];

function Eyebrow({ children }: { children: string }) {
  return <p className={styles.eyebrow}>{children}</p>;
}

export default function EvalsPage() {
  const held = buildSealed();
  const behaviors = buildBehaviors();
  const trace = buildTrace();
  const wrong = (c: { harmfulExclusions: { count: number } }) => c.harmfulExclusions.count;
  const tele = sys.spot.telemetry;

  const facts: [string, string, boolean?][] = [
    ['Model', report.model],
    ['Runs per case', String(report.runs)],
    ['Spend', `$${report.spend.spentUsd.toFixed(4)} of a $${report.spend.capUsd.toFixed(2)} cap`],
    ['Spot median latency', `${(tele.p50LatencyMs / 1000).toFixed(1)} s`],
    ['Spot p95 latency', `${(tele.p95LatencyMs / 1000).toFixed(1)} s`],
    ['Verifier calls', String(report.verification.attempts)],
    ['Verifier failures', String(report.verification.failures)],
    ['Benchmark hash', report.benchmarkSha256.slice(0, 12), true],
  ];

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <p className={styles.eyebrow}>Evaluations</p>
        <h1 className={styles.h1}>How I tested Spot</h1>
        <p className={styles.lede}>
          Spot recommends which search terms to block. A wrong block can quietly cut off real customers, so I scored accuracy and wrong blocks separately. The page leads with a held-out set that was run once, then shows the development runs and a check on an outside dataset.
        </p>
        <p className={styles.codeNote}>
          Every file path on this page opens the code behind it. <ExternalLink href={REPO_URL}>The full repository is on GitHub</ExternalLink>.
        </p>
      </header>

      <section id="held-out" className={styles.section} aria-labelledby="held-out-h">
        <Eyebrow>01 Held-out result</Eyebrow>
        <h2 id="held-out-h" className={styles.h2}>Spot got one more search right than the unguided model</h2>
        <p className={styles.sealedNote}>
          Run once. These {held.cases} cases were sealed during development and were run a single time, with {held.runs} run per case. The lock file now records that run.
        </p>
        <ul className={styles.cards}>
          {held.columns.map((c) => (
            <li key={c.key} className={`${styles.sysCard} ${c.key === 'spot' ? styles.sysSpot : ''}`}>
              <h3 className={styles.sysName}>{c.name}</h3>
              <p className={styles.sysSub}>{c.sub}</p>
              <p className={styles.sysAcc}>
                <span className={styles.big}>{c.correct} of {c.total}</span>
                <span className={styles.small}>searches correct</span>
              </p>
              <dl className={styles.sysRows}>
                <div>
                  <dt>Intended blocks caught</dt>
                  <dd>{c.caught} of {c.caughtOf}</dd>
                </div>
                <div>
                  <dt>Wrong blocks</dt>
                  <dd className={c.wrong > 0 ? styles.bad : styles.ok}>{c.wrong} of {c.wrongOf}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
        <div className={`${styles.tableWrap} ${styles.tableOnly}`}>
          <table className={styles.table}>
            <thead>
              <tr>
                <td />
                {held.columns.map((c) => (
                  <th key={c.key} scope="col" className={c.key === 'spot' ? styles.spotCol : undefined}>
                    {c.name}
                    <span className={styles.sub}>{c.sub}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Searches correct</th>
                {held.columns.map((c) => (
                  <td key={c.key} className={c.key === 'spot' ? styles.spotCol : undefined}>
                    <span className={styles.big}>{c.correct} of {c.total}</span>
                  </td>
                ))}
              </tr>
              <tr>
                <th scope="row">Intended blocks caught</th>
                {held.columns.map((c) => (
                  <td key={c.key} className={c.key === 'spot' ? styles.spotCol : undefined}>
                    <span className={styles.mid}>{c.caught} of {c.caughtOf}</span>
                  </td>
                ))}
              </tr>
              <tr>
                <th scope="row">
                  Wrong blocks
                  <span className={styles.sub}>Blocked a search that should have stayed live</span>
                </th>
                {held.columns.map((c) => (
                  <td key={c.key} className={c.key === 'spot' ? styles.spotCol : undefined}>
                    <span className={`${styles.mid} ${c.wrong > 0 ? styles.bad : styles.ok}`}>{c.wrong} of {c.wrongOf}</span>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
        <p className={styles.body}>
          Spot got {held.spotLead} more search right than the unguided model. That is a small, synthetic sample: {held.cases} cases and {held.queries} searches, labeled by one author, run once. One search is not a measured difference, and it does not show that Spot generalizes.
        </p>
        <p className={styles.meta}>
          {held.model} · ${held.spentUsd.toFixed(4)} of a ${held.capUsd.toFixed(2)} cap · benchmark hash <code>{held.hash.slice(0, 12)}</code> · Report: <SourceLink to="sealedReport" />
        </p>
      </section>

      <section id="results" className={styles.section} aria-labelledby="results-h">
        <Eyebrow>02 Development results</Eyebrow>
        <h2 id="results-h" className={styles.h2}>Guidance did most of the work. The safeguards cost one answer.</h2>
        <p className={styles.devNote}>
          Development set: these cases were visible while I built Spot, so the scores are optimistic. Three runs each. The held-out result above is the one to weigh first.
        </p>
        <ul className={styles.cards}>
          {COLUMNS.map((c) => (
            <li key={c.key} className={`${styles.sysCard} ${c.key === 'final' ? styles.sysSpot : ''}`}>
              <h3 className={styles.sysName}>{c.name}</h3>
              <p className={styles.sysSub}>{c.sub}</p>
              <p className={styles.sysAcc}>
                <span className={styles.big}>{pct(c.stats.decisionAccuracy)}</span>
                <span className={styles.small}>accuracy, {c.stats.correctDecisions} of {c.stats.expectedQueries}</span>
              </p>
              <dl className={styles.sysRows}>
                <div>
                  <dt>Wrong blocks</dt>
                  <dd className={wrong(c.stats) > 0 ? styles.bad : styles.ok}>{wrong(c.stats)}</dd>
                </div>
                <div>
                  <dt>Expected blocks found</dt>
                  <dd>{c.stats.exclude.tp} of {c.stats.exclude.tp + c.stats.exclude.fn}</dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
        <div className={`${styles.tableWrap} ${styles.tableOnly}`}>
          <table className={styles.table}>
            <thead>
              <tr>
                <td />
                {COLUMNS.map((c) => (
                  <th key={c.key} scope="col" className={c.key === 'final' ? styles.spotCol : undefined}>
                    {c.name}
                    <span className={styles.sub}>{c.sub}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <th scope="row">Decision accuracy</th>
                {COLUMNS.map((c) => (
                  <td key={c.key} className={c.key === 'final' ? styles.spotCol : undefined}>
                    <span className={styles.big}>{pct(c.stats.decisionAccuracy)}</span>
                    <span className={styles.small}>{c.stats.correctDecisions} of {c.stats.expectedQueries}</span>
                  </td>
                ))}
              </tr>
              <tr>
                <th scope="row">
                  Wrong blocks
                  <span className={styles.sub}>Blocked a search that should have stayed live</span>
                </th>
                {COLUMNS.map((c) => (
                  <td key={c.key} className={c.key === 'final' ? styles.spotCol : undefined}>
                    <span className={`${styles.big} ${wrong(c.stats) > 0 ? styles.bad : styles.ok}`}>{wrong(c.stats)}</span>
                  </td>
                ))}
              </tr>
              <tr>
                <th scope="row">Expected blocks found</th>
                {COLUMNS.map((c) => (
                  <td key={c.key} className={c.key === 'final' ? styles.spotCol : undefined}>
                    <span className={styles.mid}>{c.stats.exclude.tp} of {c.stats.exclude.tp + c.stats.exclude.fn}</span>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
        <p className={styles.meta}>
          Development set: {report.caseCount} synthetic accounts · {totalQueries} searches · {report.runs} runs each · {spot.expectedQueries} decisions · {report.model}
        </p>
        <p className={styles.body}>
          The guided prompt removed all {wrong(unguided)} wrong blocks and raised accuracy from {pct(unguided.decisionAccuracy)} to {pct(guided.decisionAccuracy)}. The code safeguards then turned one correct block into a question, which dropped accuracy to {pct(spot.decisionAccuracy)}. Section 05 shows that run.
        </p>
        <details className={styles.details}>
          <summary>Every development prediction, all three runs (not the held-out set)</summary>
          <div className={styles.traceBox}>
            <EvaluationTrace />
          </div>
        </details>
      </section>

      <section id="behaviors" className={styles.section} aria-labelledby="behaviors-h">
        <Eyebrow>03 What I test</Eyebrow>
        <h2 id="behaviors-h" className={styles.h2}>Nine behaviors, each tied to a saved case</h2>
        <p className={styles.body}>
          Each case is a small synthetic ad account: business facts, ads, landing pages and the searches that triggered them. I wrote the expected action for every search before running anything. The nine behaviors fall under six benchmark categories.
        </p>
        <BehaviorGrid behaviors={behaviors} />
      </section>

      <section id="pipeline" className={styles.section} aria-labelledby="pipeline-h">
        <Eyebrow>04 How it runs</Eyebrow>
        <h2 id="pipeline-h" className={styles.h2}>One command, scored by code</h2>
        <ol className={styles.pipeline}>
          {STAGES.map((st, i) => (
            <li key={st.title} className={styles.stage}>
              <span className={styles.stageNum}>{i + 1}</span>
              <h3 className={styles.stageTitle}>{st.title}</h3>
              {st.title === 'Systems' ? (
                <ul className={styles.lanes}>
                  <li>
                    <strong>Rule baselines</strong>
                    <SourceLink to="baselines" />
                  </li>
                  <li>
                    <strong>Unguided model</strong>
                    <span>Plain prompt, no checks</span>
                    <SourceLink to="interpret" />
                  </li>
                  <li className={styles.laneSpot}>
                    <strong>Spot</strong>
                    <span>Guided prompt → Code checks → Verifier, only for unclear blocks</span>
                    <SourceLink to="interpret" />
                    <SourceLink to="guard" />
                    <SourceLink to="review" />
                  </li>
                </ul>
              ) : (
                <>
                  <p>{st.text}</p>
                  {st.path ? <SourceLink to={st.path} /> : null}
                </>
              )}
            </li>
          ))}
        </ol>
        <h3 className={styles.h3}>Decisions that make the numbers trustworthy</h3>
        <dl className={styles.dl}>
          {DECISIONS.map(([t, d]) => (
            <div key={t} className={styles.dlRow}>
              <dt>{t}</dt>
              <dd>{d}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section id="failure" className={styles.section} aria-labelledby="failure-h">
        <Eyebrow>05 Where it failed</Eyebrow>
        <h2 id="failure-h" className={styles.h2}>One regression, traced to one rule</h2>
        <FailureTrace trace={trace} codeHref={sourceUrl(SOURCE.unsupportedExclusion)} />
        <p className={styles.body}>
          The model was right. A code check could not find a business fact that ruled the search out, so it turned the block into a question for the owner. It happened in one run of three, which is why every case runs three times. The fix is a better fact lookup, not a looser rule.
        </p>
        <p className={styles.meta}>
          The check: <SourceLink to="guardSupport" />. The fact lookup: <SourceLink to="support" />. The saved run: <SourceLink to="report" />.
        </p>
        <h3 className={styles.h3}>Does it hold up outside my own cases?</h3>
        <p className={styles.body}>
          I ran the same systems on 500 rows sampled from Amazon&apos;s ESCI product search data and scored the 250 rows labeled exact or irrelevant. The safeguards made Spot the most cautious: the fewest wrong blocks on exact matches, but the lowest accuracy. My own benchmark alone does not show that Spot generalizes.
        </p>
        <ul className={styles.cards}>
          {(['raw', 'guided', 'spot'] as const).map((sk) => (
            <li key={sk} className={`${styles.sysCard} ${sk === 'spot' ? styles.sysSpot : ''}`}>
              <h3 className={styles.sysName}>{sk === 'raw' ? 'Unguided' : sk === 'guided' ? 'Guided' : 'Spot'}</h3>
              <dl className={styles.sysRows}>
                {ESCI_ROWS.map(([label, key]) => (
                  <div key={key}>
                    <dt>{label}</dt>
                    <dd>
                      {ESCI[key][sk].k} of {ESCI[key][sk].n}
                      {key === 'accuracy' ? ` (${esciPct(ESCI[key][sk])})` : ''}
                    </dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
        <div className={`${styles.tableWrap} ${styles.tableOnly}`}>
          <table className={styles.table}>
            <thead>
              <tr>
                <td />
                <th scope="col">Unguided</th>
                <th scope="col">Guided</th>
                <th scope="col" className={styles.spotCol}>Spot</th>
              </tr>
            </thead>
            <tbody>
              {ESCI_ROWS.map(([label, key]) => (
                <tr key={key}>
                  <th scope="row">{label}</th>
                  {(['raw', 'guided', 'spot'] as const).map((sk) => {
                    const c = ESCI[key][sk];
                    return (
                      <td key={sk} className={sk === 'spot' ? styles.spotCol : undefined}>
                        <span className={styles.mid}>{c.k} of {c.n}</span>
                        {key === 'accuracy' ? <span className={styles.small}>{esciPct(c)}</span> : null}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <details className={styles.details}>
          <summary>Limits of this check</summary>
          <ul>
            {LIMITS.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </details>
        <p className={styles.meta}>
          Method: <SourceLink to="esciReadme" />. Every miss reviewed by hand: <SourceLink to="esciReview" />.
        </p>
      </section>

      <section id="reproduce" className={styles.section} aria-labelledby="reproduce-h">
        <Eyebrow>06 Reproduce</Eyebrow>
        <h2 id="reproduce-h" className={styles.h2}>Run it yourself</h2>
        <dl className={styles.facts}>
          {facts.map(([k, v, mono]) => (
            <div key={k} className={styles.fact}>
              <dt>{k}</dt>
              <dd>{mono ? <code>{v}</code> : v}</dd>
            </div>
          ))}
        </dl>
        <p className={styles.cmdLabel}>Replay the saved development report, no model calls</p>
        <pre className={styles.cmd}><code>npx tsx eval/intent/replay-dev.ts</code></pre>
        <p className={styles.meta}>
          Replay script: <SourceLink to="replay" />. Held-out report: <SourceLink to="sealedReport" />. Sealed-set lock: <SourceLink to="sealedLock">the line that refuses a second run</SourceLink>.
        </p>
        <p className={styles.cmdLabel}>The live development run behind the section 02 numbers</p>
        <pre className={styles.cmd}><code>{report.command}</code></pre>

        <h3 className={styles.h3}>A second suite for the full agent</h3>
        <p className={styles.body}>
          The intent benchmark tests single decisions. A separate suite runs the whole agent on 15 scenarios. Ten are built around five traps: a one-day dip on low volume, cheap clicks with poor leads, a brand term with weak numbers, conversions that haven&apos;t arrived yet, and a term that looks wasteful but brings high-value orders. The other five are straightforward.
        </p>
        <dl className={styles.dl}>
          {AGENT_METRICS.map(([t, d]) => (
            <div key={t} className={styles.dlRow}>
              <dt>{t}</dt>
              <dd>{d}</dd>
            </div>
          ))}
        </dl>
        <p className={styles.meta}>
          Code: <SourceLink to="agentCli" />, <SourceLink to="agentScore" /> and <SourceLink to="agentProtocol" />.
        </p>
      </section>

      <AuthorCard />

      <footer className={styles.footer}>
        <p>Read from saved reports. This page makes no model calls. <Link href="/how-it-works">How Spot works</Link></p>
      </footer>
    </div>
  );
}
