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
    note: 'Spot made no wrong blocks on these development cases.',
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

const ICON = { width: 28, height: 28, viewBox: '0 0 32 32', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: false } as const;

function IconEvidence() {
  return (
    <svg {...ICON}>
      <rect x="5" y="4" width="15" height="19" rx="2" />
      <path d="M9 10h7M9 14h7M9 18h4" />
      <circle cx="22" cy="21" r="4.5" />
      <path d="M25.3 24.3 28 27" />
    </svg>
  );
}
function IconApproval() {
  return (
    <svg {...ICON}>
      <circle cx="16" cy="10" r="4.5" />
      <path d="M7 27c0-5 4-8.5 9-8.5s9 3.5 9 8.5" />
      <path d="m12.5 10 2.5 2.5 4.5-5" />
    </svg>
  );
}
function IconWrite() {
  return (
    <svg {...ICON}>
      <path d="M5 8h22M5 16h13M5 24h9" />
      <path d="m20 23 3 3 6-7" />
    </svg>
  );
}
function IconReadback() {
  return (
    <svg {...ICON}>
      <path d="M3 16s4.5-8 13-8 13 8 13 8-4.5 8-13 8S3 16 3 16Z" />
      <circle cx="16" cy="16" r="3.5" />
    </svg>
  );
}

const STEPS: { icon: ReactNode; title: string; body: string }[] = [
  { icon: <IconEvidence />, title: 'Check the evidence', body: 'Would the block also catch a buyer?' },
  { icon: <IconApproval />, title: 'Ask for approval', body: 'A person must approve the exact search.' },
  { icon: <IconWrite />, title: 'Recheck and apply', body: 'If still safe, block only that search in one ad group.' },
  { icon: <IconReadback />, title: 'Verify the change', body: 'Read the account back before reporting success.' },
];

function Step({ step, i, stacked, group }: { step: (typeof STEPS)[number]; i: number; stacked: boolean; group: RevealState }) {
  const own = useReveal<HTMLLIElement>({ enabled: stacked });
  return (
    <li ref={own.ref} data-reveal={stacked ? own.state : group} className={styles.step} style={{ ['--i' as string]: i }}>
      <span className={styles.node}>{step.icon}</span>
      <span className={styles.stepNum}>Step {i + 1}</span>
      <h3 className={styles.h3}>{step.title}</h3>
      <p className={styles.body}>{step.body}</p>
    </li>
  );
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

export function ProofSequence() {
  const stacked = useBelow(52);
  const flow = useReveal<HTMLOListElement>({ enabled: !stacked });
  const bars = useReveal<HTMLDivElement>({ enabled: !stacked });

  return (
    <div className={styles.root}>
      <section className={styles.section} aria-labelledby="proof-flow-h">
        <p className={styles.eyebrow}>Guardrails</p>
        <h2 id="proof-flow-h" className={styles.h2}>Before a block goes through</h2>
        <ol ref={flow.ref} className={styles.flow}>
          {STEPS.map((s, i) => (
            <Step key={s.title} step={s} i={i} stacked={stacked} group={flow.state} />
          ))}
        </ol>
        <p className={styles.sim}>
          <strong>Simulated workflow.</strong> No live ad account is connected.
        </p>
      </section>

      <section className={styles.section} aria-labelledby="proof-bars-h">
        <p className={styles.eyebrow}>Evidence</p>
        <h2 id="proof-bars-h" className={styles.h2}>I tested Spot. Then I tested my assumptions.</h2>
        <p className={styles.lede}>How often did Spot and the unguided model choose the expected action?</p>
        <div ref={bars.ref} className={styles.panels}>
          {PROOF_PANELS.map((p) => (
            <BarPanel key={p.id} p={p} stacked={stacked} group={bars.state} />
          ))}
        </div>
        <p className={styles.caveat}>
          Spot trailed the unguided model on Amazon product relevance. That tests a different task, not real ad performance.{' '}
          <Link href="/evals" className={styles.link}>Development results</Link>
          {' · '}
          <a href={FAILURE_REVIEW} className={styles.link} target="_blank" rel="noopener noreferrer">ESCI failure review<span className={styles.sr}> (opens GitHub)</span></a>
        </p>
      </section>
    </div>
  );
}
