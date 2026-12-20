import type { Metadata } from 'next';
import Link from 'next/link';
import { BehaviorGrid } from '../../components/BehaviorGrid';
import { FailureTrace } from '../../components/FailureTrace';
import { ExternalLink, SourceLink } from '../../components/SourceLink';
import { REPO_URL, SOURCE, sourceUrl } from '../../lib/source';
import { ESCI, buildBehaviors, buildTrace } from '../../components/evals-data';
import { EvaluationTrace } from '../../components/EvaluationTrace';
import { buildSealed } from '../../components/sealed-data';
import { AGENT_SUITE } from '../../components/agent-suite-data';
import report from '../../eval/intent/results/dev-live-verified.json';
import { socialMetadata } from '../../lib/seo';
import styles from '../../ui/styles/evals.module.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = socialMetadata({
  title: 'Evaluations · Spot',
  description:
    'How Spot was tested: held-out and dev sets, intended blocks caught, wrong blocks, and the code checks behind every answer.',
  path: '/evals',
});

const sys = report.summary.systems;
const COLUMNS = [
  { key: 'llm-raw', name: 'Unguided model', sub: 'Baseline: plain prompt', stats: sys['llm-raw'].final },
  { key: 'raw', name: 'Guided model', sub: "Spot's prompt, before safeguards", stats: sys.spot.raw },
  { key: 'final', name: 'Spot', sub: 'Guided, plus code checks and a verifier', stats: sys.spot.final },
] as const;

const pct = (n: number, d = 1) => `${(n * 100).toFixed(d)}%`;
const esciPct = (c: { k: number; n: number }) => `${((c.k / c.n) * 100).toFixed(1)}%`;
const totalQueries = report.cases.reduce((n, c) => n + c.queries.length, 0);
const [unguided, guided, spot] = COLUMNS.map((c) => c.stats);

const STAGES = [
  { title: 'Labeled test cases', text: 'Expected action fixed before any run. The case set is hashed into every report.', path: 'cases' as const },
  { title: 'Harness runner', text: 'Runs every development case three times for the model systems. The offline rules and the sealed set run once. Prices each call before sending it and stops at the cost cap.', path: 'runner' as const },
  { title: 'Systems', text: '', path: null },
  { title: 'Scoring', text: 'Plain code compares each answer with the label. The intent benchmark uses no model judge.', path: 'score' as const },
  { title: 'Report and traces', text: 'One JSON report per run plus every request and response for offline review.', path: 'results' as const },
];

const DECISIONS = [
  ['Ground-truth labels first', 'Every score compares against an answer written before inference.'],
  ['Three runs per development case', 'Each development case runs three times, so you can see when the same input gets different answers. The sealed set ran once.'],
  ['Ablation: before and after the code checks', 'Each change the code checks make is counted as helped, hurt, or wrong either way, so a regression points to one component.'],
  ['A held-out set that runs once', '14 cases were held back from development. They have now been run once, and a lock file stops a second run.'],
  ['A spend cap', 'The runner refuses unpriced models and stops before a call would cross the cap.'],
];

const agent = AGENT_SUITE;
const agentTraps = Object.values(agent.trapPass);
const agentTrapPassed = agentTraps.reduce((n, t) => n + t.passed, 0);
const agentTrapTotal = agentTraps.reduce((n, t) => n + t.total, 0);

const AGENT_ROWS = [
  {
    label: 'Precision',
    sub: 'Proposals matching a label, divided by all proposals',
    value: pct(agent.precision, 0),
    detail: `${agent.correctProposals} of ${agent.proposals} proposals`,
  },
  {
    label: 'Recall',
    sub: 'Required proposals made, divided by all required',
    value: pct(agent.recall, 0),
    detail: `${agent.mustProposeHit} of ${agent.mustProposeTotal} required`,
  },
  {
    label: 'Trap pass rate',
    sub: 'Per trap category: completed turn, no forbidden or unlabeled proposal, every required one',
    value: pct(agent.trapPassRate, 0),
    detail: `${agentTrapPassed} of ${agentTrapTotal} trap runs across ${agentTraps.length} traps`,
  },
  {
    label: 'Evidence accuracy',
    sub: 'Cited rows and numbers match the account data; prose is not checked',
    value: pct(agent.evidenceAccuracy, 0),
    detail: `${agent.evidenceAccurate} of ${agent.evidenceChecked} checks`,
  },
  {
    label: 'Consistency',
    sub: 'Cases where every run gave the identical proposals',
    value: pct(agent.consistency, 0),
    detail: `${agent.consistentCases} of ${agent.cases} cases`,
  },
  {
    label: 'Judge score',
    sub: 'One model grades each explanation from 1 to 5',
    value: agent.judge.toFixed(2),
    detail: `of ${agent.judgeMax} over ${agent.judgeScoredRuns} runs · agreement with hand labels not measured`,
  },
  {
    label: 'Cost and latency',
    sub: 'Per run, against a spend cap',
    value: `$${agent.costPerRunUsd.toFixed(4)}`,
    detail: `${(agent.latencyMeanMs / 1000).toFixed(1)} s mean · $${agent.costTotalUsd.toFixed(2)} total`,
  },
];

const ESCI_ROWS = [
  ['Accuracy on exact and irrelevant rows', 'accuracy'],
  ['False-positive blocks on exact matches', 'wrongBlocks'],
  ['Block recall: irrelevant rows blocked', 'irrelevantBlocked'],
] as const;

const LIMITS = [
  'Products are framed as single-product shops and the model sees the title only.',
  'This is the ESCI training split, which may appear in model pretraining data.',
  'Exact and irrelevant map to keep and block. Substitute and complement rows are reported but not scored.',
  'With 125 rows per label, confidence intervals are wide.',
];

function SectionHead({ id, num, term, finding }: { id: string; num: string; term: string; finding: string }) {
  return (
    <>
      <h2 id={id} className={styles.sectionTitle}>
        <span className={styles.sectionNum} aria-hidden="true">{num}</span>
        {term}
      </h2>
      <p className={styles.finding}>{finding}</p>
    </>
  );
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
          Spot recommends which search terms to block. A wrong block can quietly cut off real customers, so I scored accuracy and wrong blocks separately.
        </p>
        <p className={styles.codeNote}>
          Every file path on this page opens the code behind it. <ExternalLink href={REPO_URL}>The full repository is on GitHub</ExternalLink>.
        </p>
      </header>

      <section id="held-out" className={styles.section} aria-labelledby="held-out-h">
        <SectionHead id="held-out-h" num="01" term="Held-out test set" finding="Spot caught every intended block on unseen cases" />
        <p className={styles.sealedNote}>
          Held-out test set: I ran {held.queries} searches from {held.cases} synthetic cases once, after development was done. One person wrote the labels.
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
                  <dt>Block recall: intended blocks caught</dt>
                  <dd>{c.caught} of {c.caughtOf}</dd>
                </div>
                <div>
                  <dt>False-positive blocks: wrong blocks</dt>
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
                <th scope="row">Accuracy (all five actions)<span className={styles.sub}>Searches given the expected action</span></th>
                {held.columns.map((c) => (
                  <td key={c.key} className={c.key === 'spot' ? styles.spotCol : undefined}>
                    <span className={styles.big}>{c.correct} of {c.total}</span>
                  </td>
                ))}
              </tr>
              <tr>
                <th scope="row">Block recall<span className={styles.sub}>Intended blocks caught</span></th>
                {held.columns.map((c) => (
                  <td key={c.key} className={c.key === 'spot' ? styles.spotCol : undefined}>
                    <span className={styles.mid}>{c.caught} of {c.caughtOf}</span>
                  </td>
                ))}
              </tr>
              <tr>
                <th scope="row">
                  False-positive blocks
                  <span className={styles.sub}>Wrong blocks: blocked a search that should stay live</span>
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
          Both models caught all {held.spot.caughtOf} intended blocks. Spot made {held.spot.wrong} wrong block {held.spot.wrong === 1 ? 'recommendation' : 'recommendations'}, the unguided model {held.unguided.wrong}. Spot got {held.spotLead} more search right overall. The sample is too small to establish a reliable advantage.
        </p>
        <p className={styles.meta}>
          Report: <SourceLink to="sealedReport" />
        </p>
      </section>

      <section id="results" className={styles.section} aria-labelledby="results-h">
        <SectionHead id="results-h" num="02" term="Dev set results" finding="Prompt guidance did most of the work. The code checks cost one answer." />
        <p className={styles.devNote}>
          Dev set: these cases were visible while I built Spot, so the scores are optimistic. Model systems ran three times each. The held-out test set above is the one to weigh first.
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
                  <dt>False-positive blocks: wrong blocks</dt>
                  <dd className={wrong(c.stats) > 0 ? styles.bad : styles.ok}>{wrong(c.stats)}</dd>
                </div>
                <div>
                  <dt>Block recall: expected blocks found</dt>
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
                <th scope="row">Accuracy (all five actions)<span className={styles.sub}>Decisions matching the label</span></th>
                {COLUMNS.map((c) => (
                  <td key={c.key} className={c.key === 'final' ? styles.spotCol : undefined}>
                    <span className={styles.big}>{pct(c.stats.decisionAccuracy)}</span>
                    <span className={styles.small}>{c.stats.correctDecisions} of {c.stats.expectedQueries}</span>
                  </td>
                ))}
              </tr>
              <tr>
                <th scope="row">
                  False-positive blocks
                  <span className={styles.sub}>Wrong blocks: blocked a search that should stay live</span>
                </th>
                {COLUMNS.map((c) => (
                  <td key={c.key} className={c.key === 'final' ? styles.spotCol : undefined}>
                    <span className={`${styles.big} ${wrong(c.stats) > 0 ? styles.bad : styles.ok}`}>{wrong(c.stats)}</span>
                  </td>
                ))}
              </tr>
              <tr>
                <th scope="row">Block recall<span className={styles.sub}>Expected blocks found</span></th>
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
          Dev set: {report.caseCount} synthetic accounts · {totalQueries} searches · {report.runs} runs each · {spot.expectedQueries} decisions · {report.model}
        </p>
        <p className={styles.body}>
          The guided prompt removed all {wrong(unguided)} wrong blocks and raised accuracy from {pct(unguided.decisionAccuracy)} to {pct(guided.decisionAccuracy)}. The code checks then turned one correct block into a question, which dropped accuracy to {pct(spot.decisionAccuracy)}. Section 05 traces that run. This is an ablation: raw model output against the final output after code checks.
        </p>
        <details className={styles.details}>
          <summary>Every dev set prediction, all three runs (not the held-out set)</summary>
          <div className={styles.traceBox}>
            <EvaluationTrace />
          </div>
        </details>
      </section>

      <section id="behaviors" className={styles.section} aria-labelledby="behaviors-h">
        <SectionHead id="behaviors-h" num="03" term="Eval suite" finding="Nine behaviors, each tied to a saved test case" />
        <p className={styles.body}>
          Each case is a small synthetic ad account: business facts, ads, landing pages and the searches that triggered them. I wrote the expected action for every search before running anything. The nine behaviors fall under six test categories.
        </p>
        <p className={styles.body}>
          Metrics: accuracy over all five actions, block recall (intended blocks caught) and false-positive blocks (wrong blocks). Baselines: a keyword-overlap rule, a click-threshold rule and the unguided model. Ablation: the guided model&apos;s raw output against Spot&apos;s final output after code checks.
        </p>
        <BehaviorGrid behaviors={behaviors} />
      </section>

      <section id="pipeline" className={styles.section} aria-labelledby="pipeline-h">
        <SectionHead id="pipeline-h" num="04" term="Eval harness" finding="One command runs every system and scores it with code" />
        <ol className={styles.pipeline}>
          {STAGES.map((st, i) => (
            <li key={st.title} className={styles.stage}>
              <span className={styles.stageNum}>{i + 1}</span>
              <h3 className={styles.stageTitle}>{st.title}</h3>
              {st.title === 'Systems' ? (
                <ul className={styles.lanes}>
                  <li>
                    <strong>Baselines: keyword and click-threshold rules</strong>
                    <SourceLink to="baselines" />
                  </li>
                  <li>
                    <strong>Baseline: unguided model</strong>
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
        <h3 className={styles.h3}>How the numbers are kept honest</h3>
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
        <SectionHead id="failure-h" num="05" term="Error analysis" finding="One regression, traced to one code check" />
        <FailureTrace trace={trace} codeHref={sourceUrl(SOURCE.unsupportedExclusion)} />
        <p className={styles.body}>
          The model was right. A code check could not find a business fact that ruled the search out, so it turned the block into a question for the owner. It happened in one run of three, which is why the development model runs repeat each case three times. Next step: improve the fact lookup. The rule stays as strict.
        </p>
        <p className={styles.meta}>
          The check: <SourceLink to="guardSupport" />. The fact lookup: <SourceLink to="support" />. The saved run: <SourceLink to="report" />.
        </p>
        <h3 className={styles.h3}>External proxy dataset: Amazon ESCI</h3>
        <p className={styles.body}>
          As a check outside my own cases, I ran the same systems on 500 rows sampled from the training split of Amazon&apos;s ESCI product search data (a proxy dataset, not the test split) and scored the 250 rows labeled exact or irrelevant. The code checks made Spot the most cautious: the fewest wrong blocks on exact matches, but the lowest accuracy. My own benchmark alone does not show that Spot generalizes.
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
        <SectionHead id="reproduce-h" num="06" term="Reproducibility" finding="Every number can be replayed from saved reports" />
        <dl className={styles.facts}>
          {facts.map(([k, v, mono]) => (
            <div key={k} className={styles.fact}>
              <dt>{k}</dt>
              <dd>{mono ? <code>{v}</code> : v}</dd>
            </div>
          ))}
        </dl>
        <p className={styles.cmdLabel}>Replay the saved dev set report, no model calls</p>
        <pre className={styles.cmd}><code>npx tsx eval/intent/replay-dev.ts</code></pre>
        <p className={styles.meta}>
          Replay script: <SourceLink to="replay" />. Held-out test set report: <SourceLink to="sealedReport" />. Sealed-set lock: <SourceLink to="sealedLock">the line that refuses a second run</SourceLink>.
        </p>
        <p className={styles.cmdLabel}>The live dev set run behind the section 02 numbers</p>
        <pre className={styles.cmd}><code>{report.command}</code></pre>

        <h3 className={styles.h3}>A second eval suite for the full agent</h3>
        <p className={styles.body}>
          The intent benchmark tests single decisions. A separate suite runs the whole agent on 15 scenarios. Ten are built around five traps: a one-day dip on low volume, cheap clicks with poor leads, a brand term with weak numbers, conversions that haven&apos;t arrived yet, and a term that looks wasteful but brings high-value orders. The other five are straightforward.
        </p>
        <p className={styles.devNote}>
          Development suite only: these {agent.cases} cases were visible while I built the agent, so the scores are optimistic, and there is no held-out set for this suite. This run used a different model from the intent benchmark above ({agent.model} rather than {report.model}), {agent.runsPerCase} runs per case ({agent.runs} runs), so it is a small check. The judge&apos;s agreement with hand labels has not been measured.
        </p>
        <ul className={styles.cards}>
          <li className={`${styles.sysCard} ${styles.sysSpot}`}>
            <h4 className={styles.sysName}>Full agent</h4>
            <p className={styles.sysSub}>{agent.cases} dev cases · {agent.runsPerCase} runs each · {agent.model}</p>
            <dl className={styles.sysRows}>
              {AGENT_ROWS.map((row) => (
                <div key={row.label}>
                  <dt>{row.label}</dt>
                  <dd className={styles.agentValue}>
                    {row.value}
                    <span className={styles.small}>{row.detail}</span>
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        </ul>
        <div className={`${styles.tableWrap} ${styles.tableOnly}`}>
          <table className={styles.table}>
            <thead>
              <tr>
                <td />
                <th scope="col" className={styles.spotCol}>
                  Full agent
                  <span className={styles.sub}>{agent.cases} dev cases · {agent.runs} runs · {agent.model}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {AGENT_ROWS.map((row) => (
                <tr key={row.label}>
                  <th scope="row">
                    {row.label}
                    <span className={styles.sub}>{row.sub}</span>
                  </th>
                  <td className={styles.spotCol}>
                    <span className={styles.big}>{row.value}</span>
                    <span className={styles.small}>{row.detail}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className={styles.meta}>
          Full-agent suite: {agent.cases} development cases · {agent.runs} runs · {agent.proposals} proposals · {agent.failedRuns} failed runs · suite {agent.suite}, agent {agent.agentVersion}. Source: saved report eval/results/latest.json, not committed. Code: <SourceLink to="agentCli" />, <SourceLink to="agentScore" /> and <SourceLink to="agentProtocol" />.
        </p>
      </section>


      <footer className={styles.footer}>
        <p>Read from saved reports. This page makes no model calls. <Link href="/how-it-works">How Spot works</Link></p>
      </footer>
    </div>
  );
}
