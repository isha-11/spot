'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import styles from '../ui/styles/proof-sequence.module.css';

const FAILURE_REVIEW = 'https://github.com/isha-11/spot/blob/main/eval/esci/failure-review.md';

export type ProofRow = { label: string; right: number; total: number; tone: 'spot' | 'plain' };
export type ProofPanel = { id: string; kicker: string; title: string; note: string; rows: ProofRow[] };

export const PROOF_PANELS: ProofPanel[] = [
  {
    id: 'dev',
    kicker: 'Synthetic development suite',
    title: 'Correct decisions, 111 expected queries',
    note: 'Synthetic and not held out. Zero wrong blocks.',
    rows: [
      { label: 'Spot', right: 108, total: 111, tone: 'spot' },
      { label: 'Unguided', right: 94, total: 111, tone: 'plain' },
    ],
  },
  {
    id: 'esci',
    kicker: 'Amazon ESCI training diagnostic',
    title: 'Correct decisions, 250 sampled rows',
    note: 'Spot scored lower here. Titles only, single-product shop.',
    rows: [
      { label: 'Spot', right: 169, total: 250, tone: 'spot' },
      { label: 'Unguided', right: 183, total: 250, tone: 'plain' },
    ],
  },
];

export function pct(right: number, total: number): number {
  return Math.round((right / total) * 1000) / 10;
}

function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [armed, setArmed] = useState(false);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || typeof IntersectionObserver === 'undefined') return;
    const r = el.getBoundingClientRect();
    if (r.top < window.innerHeight * 0.6 && r.bottom > 0) return;
    setArmed(true);
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) {
          setSeen(true);
          io.disconnect();
        }
      },
      { threshold: 0.35 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return { ref, state: armed && !seen ? 'idle' : 'lit' };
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

const STEPS: { icon: ReactNode; title: string; body: string; sample: string }[] = [
  { icon: <IconEvidence />, title: 'Check evidence and collateral', body: 'Does the data support the block, and what else would it stop?', sample: 'Sample: “free” appears in 3 sample search terms, none for the product.' },
  { icon: <IconApproval />, title: 'Human approval required', body: 'Nothing moves until a person says yes.', sample: 'Sample: waiting for a person. Nothing approved.' },
  { icon: <IconWrite />, title: 'Revalidate, then exact write', body: 'Re-check just before acting, then change one named ad group.', sample: 'Sample: one ad group, one negative keyword.' },
  { icon: <IconReadback />, title: 'Verify by read-back', body: 'Read the change back and confirm it matches.', sample: 'Sample: read-back matches the proposal.' },
];

export function ProofSequence() {
  const flow = useReveal<HTMLOListElement>();
  const bars = useReveal<HTMLDivElement>();

  return (
    <div className={styles.root}>
      <section className={styles.section} aria-labelledby="proof-flow-h">
        <p className={styles.eyebrow}>Guardrails</p>
        <h2 id="proof-flow-h" className={styles.h2}>Before a block goes through</h2>
        <p className={styles.lede}>Four checks, in order. Skipping one is not an option.</p>
        <ol ref={flow.ref} className={styles.flow} data-state={flow.state}>
          {STEPS.map((s, i) => (
            <li key={s.title} className={styles.step} style={{ ['--i' as string]: i }}>
              <span className={styles.node}>{s.icon}</span>
              <span className={styles.stepNum}>Step {i + 1}</span>
              <h3 className={styles.h3}>{s.title}</h3>
              <p className={styles.body}>{s.body}</p>
              <p className={styles.sample}>{s.sample}</p>
            </li>
          ))}
        </ol>
        <p className={styles.sim}>
          <strong>Simulated illustration.</strong> The sample lines are made up to show the shape. Nothing here was approved or written to an ad account.
        </p>
      </section>

      <section className={styles.section} aria-labelledby="proof-bars-h">
        <p className={styles.eyebrow}>Evidence</p>
        <h2 id="proof-bars-h" className={styles.h2}>I tested Spot. Then I tested my assumptions.</h2>
        <p className={styles.lede}>Two different tasks, so compare within a panel, not across them. Bars run 0 to 100 percent.</p>
        <div ref={bars.ref} className={styles.panels} data-state={bars.state}>
          {PROOF_PANELS.map((p) => (
            <figure key={p.id} className={styles.panel}>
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
          ))}
        </div>
        <p className={styles.caveat}>
          ESCI is an external product-search proxy, not ads. On it Spot underperformed the unguided model, and I kept that result in.{' '}
          <Link href="/evals" className={styles.link}>Full evals</Link>
          {' · '}
          <a href={FAILURE_REVIEW} className={styles.link} target="_blank" rel="noopener noreferrer">ESCI failure review<span className={styles.sr}> (opens GitHub)</span></a>
        </p>
      </section>
    </div>
  );
}
