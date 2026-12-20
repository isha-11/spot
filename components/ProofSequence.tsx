import Link from 'next/link';
import styles from '../ui/styles/proof-sequence.module.css';

/** Figures from eval/intent/results/sealed.json (spot, final). Verified in tests/proof-sequence.test.ts. */
export const SEALED = {
  cases: 14,
  searches: 33,
  runs: 1,
  blocksExpected: 8,
  blocksFound: 8,
  otherSearches: 25,
  otherFlagged: 1,
  correct: 26,
  actions: 5,
} as const;

function Marks({ total, flagged, tone }: { total: number; flagged: number; tone: 'caught' | 'safe' }) {
  return (
    <span className={styles.marks} data-tone={tone} aria-hidden="true">
      {Array.from({ length: total }, (_, i) => {
        const hit = tone === 'caught' ? true : i >= total - flagged;
        return <span key={i} className={styles.mark} data-hit={hit ? 'yes' : 'no'} data-flag={tone === 'safe' && hit ? 'yes' : undefined} />;
      })}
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
          {d.cases} held-out synthetic cases, {d.searches} searches, one run. These are Spot&rsquo;s block
          recommendations, not live savings.
        </p>

        <div className={styles.results}>
          <figure className={styles.result} data-kind="caught">
            <Marks total={d.blocksExpected} flagged={0} tone="caught" />
            <p className={styles.big}>
              {d.blocksFound}<span className={styles.of}>/{d.blocksExpected}</span>
            </p>
            <figcaption className={styles.cap}>
              expected blocks identified
              <span className={styles.sr}>. Eight of eight searches that should be blocked were recommended for blocking.</span>
            </figcaption>
          </figure>

          <figure className={styles.result} data-kind="safe">
            <Marks total={d.otherSearches} flagged={d.otherFlagged} tone="safe" />
            <p className={styles.big}>
              {d.otherFlagged}<span className={styles.of}>/{d.otherSearches}</span>
            </p>
            <figcaption className={styles.cap}>
              other searches incorrectly flagged
              <span className={styles.sr}>. One of 25 searches that should not be blocked was recommended for blocking. It is the outlined mark.</span>
            </figcaption>
          </figure>

          <div className={styles.rule}>
            <span className={styles.ruleIcon} aria-hidden="true">✓</span>
            <p className={styles.big} style={{ fontSize: '1.35rem' }}>Human approval</p>
            <p className={styles.cap}>
              is required for every block. This is a design rule, not a measured percentage.
            </p>
          </div>
        </div>

        <p className={styles.context}>
          Across all five actions Spot chose correctly on {d.correct} of {d.searches} searches.
        </p>
        <p className={styles.caveat}>
          Synthetic cases, one run. This measures recommendation quality, not real ad savings.
        </p>
        <Link href="/evals" className={styles.cta}>View full evaluation</Link>
      </section>
    </div>
  );
}
