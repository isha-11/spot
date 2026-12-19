'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { useBelow, useReveal, type RevealState } from './useReveal';
import { buildTrace, TRACE_QUERY_ID } from './proof-trace';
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
const leadsText = (n: number) => `${n} qualified ${n === 1 ? 'lead' : 'leads'}`;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

type Line = { k: string; v: string; tone?: 'ok' | 'bad' | 'warn' };
type Stage = {
  icon: ReactNode;
  title: string;
  lead: string;
  source: string;
  left: { label: string; lines: Line[] };
  right: { label: string; lines: Line[]; tone?: 'ok' | 'bad' | 'warn' };
  gate?: string;
};

const STAGES: Stage[] = [
  {
    icon: <IconEvidence />,
    title: 'Classify with evidence',
    lead: 'The model must cite a business fact that rules the search out.',
    source: 'model.response',
    left: {
      label: 'Search term',
      lines: [
        { k: 'query', v: `“${TRACE.query}”` },
        { k: 'ad group', v: TRACE.adGroupId },
        { k: '30 days', v: `${TRACE.clicks} clicks · ${leadsText(TRACE.qualifiedLeads)}` },
      ],
    },
    right: {
      label: 'Finding',
      lines: [
        { k: 'decision', v: 'exclude', tone: 'bad' },
        { k: 'cites', v: `${TRACE.fact.id}: “${TRACE.fact.text}”` },
      ],
    },
  },
  {
    icon: <IconCollateral />,
    title: 'Count the collateral',
    lead: 'Plain code replays each candidate block against the account’s other searches.',
    source: 'lib/intent/matching.ts',
    left: {
      label: `Broad block “${TRACE.broad.rule}”`,
      lines: [
        { k: 'blocks', v: plural(TRACE.broad.blocked, 'search') },
        { k: 'would lose', v: leadsText(TRACE.broad.lostLeads), tone: 'bad' },
        { k: 'includes', v: `“${TRACE.broad.example}”` },
      ],
    },
    right: {
      label: 'Exact block',
      lines: [
        { k: 'blocks', v: plural(TRACE.exact.blocked, 'search') },
        { k: 'would lose', v: leadsText(TRACE.exact.lostLeads), tone: 'ok' },
        { k: 'scope', v: 'one ad group, exact match' },
      ],
    },
  },
  {
    icon: <IconApproval />,
    title: 'A person approves',
    lead: 'Spot only proposes. Nothing is written until the account owner approves this exact record.',
    source: 'proposal.created',
    left: {
      label: 'Proposal',
      lines: [
        { k: 'type', v: 'add_negative_keyword' },
        { k: 'adGroupId', v: TRACE.target.adGroupId },
        { k: 'keyword', v: TRACE.target.keyword },
        { k: 'matchType', v: TRACE.target.matchType },
      ],
    },
    right: {
      label: 'Approval gate',
      tone: 'warn',
      lines: [
        { k: 'state', v: 'awaiting_approval', tone: 'warn' },
        { k: 'next', v: 'approved or rejected by the owner' },
      ],
    },
    gate: 'A person approves here. This page shows the path and has no approve control.',
  },
  {
    icon: <IconScope />,
    title: 'Revalidate the exact scope',
    lead: 'Right before the write, the applier re-reads the account. Any drift stops it.',
    source: 'lib/intent/revalidate.ts',
    left: {
      label: 'Still true?',
      lines: [
        { k: 'owner', v: 'proposal and account match' },
        { k: 'audit', v: 'input fingerprint unchanged' },
        { k: 'search term', v: `same ad group, still ${leadsText(0)}` },
        { k: 'request', v: 'exact negative in that ad group' },
      ],
    },
    right: {
      label: 'If anything differs',
      lines: [
        { k: 'result', v: 'stale: no write', tone: 'warn' },
        { k: 'key', v: `intent:<turnId>:${TRACE_QUERY_ID}` },
      ],
    },
  },
  {
    icon: <IconReadback />,
    title: 'Verify by reading back',
    lead: 'Success is reported only when the account shows the change that was requested.',
    source: 'apply.confirmed → ledger.updated',
    left: {
      label: 'Requested',
      lines: [
        { k: 'adGroupId', v: TRACE.requested.adGroupId },
        { k: 'keyword', v: TRACE.requested.keyword },
        { k: 'matchType', v: TRACE.requested.matchType },
      ],
    },
    right: {
      label: 'Confirmed by read-back',
      tone: 'ok',
      lines: [
        { k: 'adGroupId', v: TRACE.confirmed.adGroupId },
        { k: 'keyword', v: TRACE.confirmed.keyword },
        { k: 'matchType', v: TRACE.confirmed.matchType },
        { k: 'outcome', v: TRACE.verified ? 'confirmed' : 'partially_applied', tone: TRACE.verified ? 'ok' : 'warn' },
      ],
    },
  },
];

function Records({ stage }: { stage: Stage }) {
  return (
    <div className={styles.pair}>
      {[stage.left, stage.right].map((rec, i) => (
        <div key={rec.label} className={styles.record} data-tone={i === 1 ? stage.right.tone : undefined}>
          <p className={styles.recLabel}>{rec.label}</p>
          <dl className={styles.recLines}>
            {rec.lines.map((l) => (
              <div key={l.k} className={styles.recLine}>
                <dt>{l.k}</dt>
                <dd data-tone={l.tone}>{l.v}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </div>
  );
}

function StageItem({ stage, i }: { stage: Stage; i: number }) {
  return (
    <li className={styles.stage} data-gate={stage.gate ? '' : undefined}>
      <span className={styles.node} aria-hidden="true">{stage.icon}</span>
      <div className={styles.stageBody}>
        <p className={styles.stageMeta}>
          <span className={styles.stepNum}>Stage {i + 1}</span>
          <code className={styles.source}>{stage.source}</code>
        </p>
        <h3 className={styles.h3}>{stage.title}</h3>
        <p className={styles.body}>{stage.lead}</p>
        <Records stage={stage} />
        {stage.gate ? <p className={styles.gate}><IconApproval /> <span>{stage.gate}</span></p> : null}
      </div>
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
  const bars = useReveal<HTMLDivElement>({ enabled: !stacked });
  const trace = useReveal<HTMLOListElement>();

  return (
    <div className={styles.root}>
      <section className={styles.section} aria-labelledby="proof-flow-h">
        <p className={styles.eyebrow}>Guardrails · Durable turn log · Northwind Coffee</p>
        <h2 id="proof-flow-h" className={styles.h2}>From search query to confirmed block</h2>
        <p className={styles.lede}>
          One successful path for “{TRACE.query}”, with the record each stage hands to the next.
        </p>
        <p className={styles.sim} role="note">
          <strong>Illustrative, synthetic.</strong> Built from the Northwind demo data and Spot’s own code. It is not live
          telemetry, and no ad account or approval is real.
        </p>
        <ol ref={trace.ref} data-reveal={trace.state} className={styles.trace}>
          {STAGES.map((st, i) => (
            <StageItem key={st.title} stage={st} i={i} />
          ))}
        </ol>
        <p className={styles.durable}>
          <strong>Why it survives a crash.</strong> Each step is an event in Postgres. A replacement worker claims the lease and
          replays the recorded <code>model.response</code> instead of asking again, and the write reuses one idempotency key, so
          nothing is applied twice.
        </p>
        <details className={styles.inspect}>
          <summary>Inspect the event contracts</summary>
          <pre className={styles.pre} tabIndex={0}>{JSON.stringify({
            'proposal.created': { proposalId: '<id>', type: 'add_negative_keyword', target: { accountId: '<accountId>', ...TRACE.target }, reason: '…' },
            'apply.confirmed': { proposalId: '<id>', requested: { accountId: '<accountId>', ...TRACE.requested }, confirmed: { ...TRACE.confirmed, id: '…', createdAt: '…' } },
            'ledger.updated': { proposalId: '<id>', outcome: 'confirmed' },
          }, null, 2)}</pre>
        </details>
        <p className={styles.caveat}>
          <Link href="/how-it-works" className={styles.link}>How it works</Link>
          {' · '}
          <Link href="/stories" className={styles.link}>Try the demo</Link>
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
