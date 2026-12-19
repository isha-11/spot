'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { useBelow, useReveal, type RevealState } from './useReveal';
import styles from '../ui/styles/proof-sequence.module.css';

const FAILURE_REVIEW = 'https://github.com/isha-11/spot/blob/main/eval/esci/failure-review.md';

export type ProofRow = { label: string; right: number; total: number; tone: 'spot' | 'plain' };
export type ProofPanel = { id: string; kicker: string; title: string; note: string; rows: ProofRow[] };

export const PROOF_PANELS: ProofPanel[] = [
  {
    id: 'dev',
    kicker: 'Synthetic development suite',
    title: '37 searches, three runs each',
    note: 'Harmful blocks: Spot 0, unguided model 6.',
    rows: [
      { label: 'Spot', right: 108, total: 111, tone: 'spot' },
      { label: 'Unguided', right: 94, total: 111, tone: 'plain' },
    ],
  },
  {
    id: 'esci',
    kicker: 'Amazon ESCI training diagnostic',
    title: '250 scored product matches',
    note: 'Only Exact and Irrelevant labels were scored.',
    rows: [
      { label: 'Spot', right: 169, total: 250, tone: 'spot' },
      { label: 'Unguided', right: 183, total: 250, tone: 'plain' },
    ],
  },
];

export function pct(right: number, total: number): number {
  return Math.round((right / total) * 1000) / 10;
}

function BarPanel({ p, stacked, group }: { p: ProofPanel; stacked: boolean; group: RevealState }) {
  const own = useReveal<HTMLElement>({ enabled: stacked });
  return (
    <figure ref={own.ref} data-reveal={stacked ? own.state : group} className={styles.panel}>
      <figcaption>
        <span className={styles.kicker}>{p.kicker}</span>
        <span className={styles.panelTitle}>{p.title}</span>
      </figcaption>
      <div className={styles.rows}>
        {p.rows.map((r, i) => {
          const v = pct(r.right, r.total);
          return (
            <div key={r.label} className={styles.row} data-tone={r.tone}>
              <div className={styles.rowHead}>
                <span>{r.label}</span>
                <span className={styles.fig}>
                  {r.right}/{r.total} <span className={styles.dim}>({v}%)</span>
                </span>
              </div>
              <div
                className={styles.track}
                role="img"
                aria-label={`${p.kicker}: ${r.label} ${r.right} of ${r.total}, ${v} percent`}
              >
                <span className={styles.fill} style={{ ['--w' as string]: `${v}%`, ['--d' as string]: `${i * 0.18}s` }} />
              </div>
            </div>
          );
        })}
      </div>
      <p className={styles.panelNote}>{p.note}</p>
    </figure>
  );
}

export function ProofSequence({ children }: { children: ReactNode }) {
  const stacked = useBelow(52);
  const bars = useReveal<HTMLDivElement>({ enabled: !stacked });

  return (
    <div className={styles.root}>
      <section className={styles.section} aria-labelledby="proof-bars-h">
        <p className={styles.eyebrow}>Evaluation</p>
        <h2 id="proof-bars-h" className={styles.h2}>How often did Spot get it right?</h2>
        {children}
        <p className={styles.lede}>Spot beat the unguided model on simulated ad searches and fell behind on Amazon product matches.</p>
        <div ref={bars.ref} className={styles.panels}>
          {PROOF_PANELS.map((p) => (
            <BarPanel key={p.id} p={p} stacked={stacked} group={bars.state} />
          ))}
        </div>
        <p className={styles.caveat}>
          Neither test measures real ad savings.{' '}
          <Link href="/evals" className={styles.link}>Development results</Link>
          {' · '}
          <a href={FAILURE_REVIEW} className={styles.link} target="_blank" rel="noopener noreferrer">ESCI failure review<span className={styles.sr}> (opens GitHub)</span></a>
        </p>
      </section>
    </div>
  );
}
