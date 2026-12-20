import Link from 'next/link';
import report from '../eval/intent/results/sealed.json';
import styles from '../ui/styles/proof-sequence.module.css';

const spot = report.summary.systems.spot.final;

/** Figures derived from eval/intent/results/sealed.json (Spot, final decisions). */
export const SEALED = {
  cases: report.caseCount,
  searches: spot.expectedQueries,
  blocksExpected: spot.exclude.tp + spot.exclude.fn,
  blocksFound: spot.exclude.tp,
  otherSearches: spot.harmfulExclusions.expectedNonExclude,
  otherFlagged: spot.harmfulExclusions.count,
  correct: spot.correctDecisions,
};

function Marks({ total, filled, tone }: { total: number; filled: number; tone: 'caught' | 'flagged' }) {
  return (
    <span className={styles.marks} data-tone={tone} aria-hidden="true">
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={styles.mark} data-hit={i < filled ? 'yes' : 'no'} />
      ))}
    </span>
  );
}

export function ProofSequence() {
  const d = SEALED;
  return (
    <div className={styles.root}>
      <section className={styles.section} aria-labelledby="proof-h">
        <p className={styles.eyebrow}>Held-out evaluation</p>
        <h2 id="proof-h" className={styles.h2}>Can Spot flag the wrong searches without blocking buyers?</h2>
        <p className={styles.lede}>
          One run on {d.cases} held-out synthetic cases. These are recommendations, not changes to a live account.
        </p>

        <div className={styles.results}>
          <figure className={styles.result} data-kind="caught">
            <p className={styles.big}>
              {d.blocksFound}<span className={styles.of}>/{d.blocksExpected}</span>
            </p>
            <figcaption className={styles.cap}>expected blocks identified</figcaption>
            <Marks total={d.blocksExpected} filled={d.blocksFound} tone="caught" />
          </figure>

          <figure className={styles.result} data-kind="safe">
            <p className={styles.big}>
              {d.otherFlagged}<span className={styles.of}>/{d.otherSearches}</span>
            </p>
            <figcaption className={styles.cap}>other searches incorrectly flagged</figcaption>
            <Marks total={d.otherSearches} filled={d.otherFlagged} tone="flagged" />
          </figure>

          <div className={styles.rule}>
            <p className={styles.big} style={{ fontSize: '1.35rem' }}>Human approval</p>
            <p className={styles.cap}>Every block needs your sign-off before Spot can apply it.</p>
            <span className={styles.ruleIcon} aria-hidden="true">✓</span>
          </div>
        </div>

        <p className={styles.context}>
          Across all action types, Spot chose correctly on {d.correct} of {d.searches} searches.
        </p>
        <Link href="/evals" className={styles.cta}>View full evaluation</Link>
      </section>
    </div>
  );
}
