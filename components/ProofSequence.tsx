'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { useBelow, useReveal, type RevealState } from './useReveal';
import { buildTrace } from './proof-trace';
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
function IconCollateral() {
  return (
    <svg {...ICON}>
      <circle cx="12" cy="16" r="8" />
      <circle cx="21" cy="16" r="8" />
    </svg>
  );
}
function IconScope() {
  return (
    <svg {...ICON}>
      <path d="M4 10V4h6M22 4h6v6M28 22v6h-6M10 28H4v-6" />
      <circle cx="16" cy="16" r="4" />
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

const TRACE = buildTrace();
const SCOPE = `${TRACE.scope.adGroupId} · ${TRACE.scope.matchType}`;

const ROWS: { icon: ReactNode; name: string; lines: ReactNode[]; gate?: boolean }[] = [
  {
    icon: <IconEvidence />,
    name: 'Classify',
    lines: [
      <>“{TRACE.query}” <i>→</i> commercial buyers only</>,
      <><b>exclude</b> · cites <code>{TRACE.fact.id}</code></>,
    ],
  },
  {
    icon: <IconCollateral />,
    name: 'Check scope',
    lines: [<>{SCOPE} · <b>{TRACE.searches} search</b> · <b>{TRACE.pastQualifiedLeads} past qualified leads</b></>],
  },
  {
    icon: <IconApproval />,
    name: 'Human decides',
    gate: true,
    lines: [<>waits for a person <i>→</i> if approved</>],
  },
  {
    icon: <IconScope />,
    name: 'Revalidate',
    lines: [<>one exact negative, one ad group · drift stops the write</>],
  },
  {
    icon: <IconReadback />,
    name: 'Read back',
    lines: [<>shows <code>{TRACE.scope.adGroupId}</code> · exact · “{TRACE.scope.keyword}”</>],
  },
];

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
  const bars = useReveal<HTMLDivElement>({ enabled: !stacked });
  const trace = useReveal<HTMLOListElement>();

  return (
    <div className={styles.root}>
      <section className={styles.section} aria-labelledby="proof-flow-h">
        <p className={styles.eyebrow}>Guardrails</p>
        <h2 id="proof-flow-h" className={styles.h2}>From search query to confirmed block</h2>
        <div className={styles.term}>
          <p className={styles.termBar}>
            <span>Durable turn log · Northwind Coffee</span>
            <span className={styles.tag}>illustrative · synthetic · not live telemetry</span>
          </p>
          <ol ref={trace.ref} data-reveal={trace.state} className={styles.log}>
            {ROWS.map((r, i) => (
              <li key={r.name} className={styles.row} data-gate={r.gate ? '' : undefined}>
                <span className={styles.node} aria-hidden="true">{r.icon}</span>
                <span className={styles.name}><span className={styles.num}>{i + 1}</span> {r.name}</span>
                <span className={styles.rec}>
                  {r.lines.map((l, j) => <span key={j} className={styles.recLine}>{l}</span>)}
                </span>
                {r.gate ? <span className={styles.gateNote}>approval boundary · no approve control on this page</span> : null}
              </li>
            ))}
          </ol>
        </div>
        <p className={styles.durable}>
          If a worker dies mid-audit, its replacement replays the saved model response instead of calling the model again, and a
          retried write reuses the same idempotency key.{' '}
          <Link href="/how-it-works" className={styles.link}>How it works</Link>
        </p>
        <details className={styles.inspect}>
          <summary>Inspect example records</summary>
          <pre className={styles.pre} tabIndex={0}>{JSON.stringify({
            proposal: { type: 'add_negative_keyword', target: { accountId: '<accountId>', ...TRACE.scope } },
            readBack: { ...TRACE.scope, id: '<id>' },
          }, null, 2)}</pre>
        </details>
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
