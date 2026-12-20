'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { clientPost, STATIC_DEMO } from './api';
import { ClarifyAsk, type SubmitResult } from './ClarifyAsk';
import { approveOutcome, blockImpact, REJECT_OUTCOME, stepAction, stepDone, type Impact, type Step } from './guided-model';
import { leadsLabel, outcomeView, usd, type IntentAudit, type RowView } from './intent-view';
import { motionAllowed } from './useReveal';
import { VERDICT } from './verdicts';
import g from '../ui/styles/guided.module.css';
import s from '../ui/styles/intent.module.css';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type Props = {
  steps: Step[];
  active: number;
  onActive: (i: number, focus: boolean) => void;
  onSummary: () => void;
  audit: IntentAudit;
  rows: RowView[];
  turnId: string;
  accountId: string;
  readOnly: boolean;
  onChanged: () => void;
  onNavigate: (turnId: string) => void;
  focusToken: number;
};

export function GuidedSteps(p: Props) {
  const { steps, active } = p;
  const step = steps[active];
  const heading = useRef<HTMLHeadingElement>(null);
  const seen = useRef(0);
  // Searches approved or rejected during this visit play the consequence. Saved ones show the result at once.
  const [fresh, setFresh] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (p.focusToken === seen.current) return;
    seen.current = p.focusToken;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: 'center', behavior: motionAllowed() ? 'smooth' : 'auto' });
  }, [p.focusToken]);

  if (!step) return null;
  const last = active === steps.length - 1;
  const nextLabel = last ? 'See your summary' : 'Next search';

  return (
    <section className={g.flow} aria-labelledby="flow-h" id="flow">
      <p className={g.eyebrow}>What needs you</p>
      <h2 className="sr-only" id="flow-h">Review what needs your decision</h2>
      <nav className={g.progress} aria-label="Steps">
        <div className={g.progressTop}>
          <p className={g.progressLabel} aria-live="polite">Step {active + 1} of {steps.length}</p>
          <button type="button" className={g.skip} onClick={p.onSummary}>Skip to summary</button>
        </div>
        <ol className={g.dots}>
          {steps.map((st, i) => (
            <li key={st.row.queryId}>
              <button
                type="button"
                className={cx(g.dot, stepDone(st) ? g.dot_done : i === active && g.dot_now)}
                aria-current={i === active ? 'step' : undefined}
                aria-label={`Step ${i + 1}: ${st.kind === 'ask' ? 'question' : 'block'} “${st.row.text}”${stepDone(st) ? ', decided' : ''}`}
                onClick={() => p.onActive(i, false)}
              />
            </li>
          ))}
        </ol>
      </nav>

      {step.kind === 'block' ? (
        <BlockStep
          key={step.row.queryId}
          row={step.row}
          rows={p.rows}
          audit={p.audit}
          readOnly={p.readOnly}
          fresh={fresh.has(step.row.queryId)}
          heading={heading}
          nextLabel={nextLabel}
          onNext={() => (last ? p.onSummary() : p.onActive(active + 1, true))}
          onDecided={(id) => {
            setFresh((f) => new Set(f).add(id));
            p.onChanged();
          }}
        />
      ) : (
        <AskStep
          key={step.row.queryId}
          row={step.row}
          audit={p.audit}
          turnId={p.turnId}
          accountId={p.accountId}
          readOnly={p.readOnly}
          heading={heading}
          onNavigate={p.onNavigate}
        />
      )}
    </section>
  );
}

function Stats({ row }: { row: RowView }) {
  return (
    <dl className={g.stepStats}>
      <div><dt>Spent so far</dt><dd>{usd(row.costCents)}</dd></div>
      <div><dt>Qualified leads</dt><dd>{row.qualifiedLeads}</dd></div>
      <div><dt>Clicks</dt><dd>{row.clicks}</dd></div>
    </dl>
  );
}

function Why({ row }: { row: RowView }) {
  return row.reason ? <p className={g.why}><span className={g.whyLabel}>Why</span>{row.reason}</p> : null;
}

function Evidence({ row }: { row: RowView }) {
  if (row.citations.length === 0 && !row.ad && !row.page) return null;
  return (
    <details className={g.more}>
      <summary>Evidence behind this verdict</summary>
      <ul className={s.cites}>
        {row.citations.map((c) => (
          <li key={c.id}><span className={s.cite}>{c.label}</span> {c.body}</li>
        ))}
      </ul>
      <p className={s.fine}>{row.clicks} clicks over {row.daysObserved} days · {usd(row.costCents)} spent · {leadsLabel(row.qualifiedLeads)}</p>
    </details>
  );
}

function BlockStep({ row, rows, audit, readOnly, fresh, heading, nextLabel, onNext, onDecided }: {
  row: RowView;
  rows: RowView[];
  audit: IntentAudit;
  readOnly: boolean;
  fresh: boolean;
  heading: React.RefObject<HTMLHeadingElement | null>;
  nextLabel: string;
  onNext: () => void;
  onDecided: (queryId: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const impact = useMemo(() => blockImpact(audit, row, rows), [audit, row, rows]);
  const action = stepAction(row);
  const open = !action && !!row.proposal && !readOnly && row.proposal.state === 'awaiting_approval';

  async function decide(a: 'approve' | 'reject') {
    if (!row.proposal || busy) return;
    setBusy(true);
    setError(null);
    const res = await clientPost(`/api/proposals/${encodeURIComponent(row.proposal.id)}/decision`, { action: a });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    onDecided(row.queryId);
  }

  const idp = `step-${row.queryId}`;
  return (
    <div className={g.stepCard}>
      <div className={g.stepHead}>
        <span className={cx(g.stamp, g.stamp_exclude)}>{VERDICT.exclude}</span>
        <Stats row={row} />
      </div>
      <h3 className={g.stepQuery} id={`${idp}-t`} tabIndex={-1} ref={heading}>“{row.text}”</h3>
      <Why row={row} />
      <Evidence row={row} />
      <ImpactPreview impact={impact} row={row} />
      {open ? (
        <>
          <div className={g.decide} role="group" aria-labelledby={`${idp}-t`}>
            <button type="button" className={g.big} onClick={() => void decide('approve')} disabled={busy}>Approve block</button>
            <button type="button" className={g.bigGhost} onClick={() => void decide('reject')} disabled={busy}>Reject</button>
          </div>
          <p className={cx(g.fine, g.decideNote)}>
            {STATIC_DEMO ? 'Simulated: this is saved in your browser only and changes no real account. ' : ''}Reject means not now: the search keeps running.
          </p>
          {error ? <p className={s.error} role="alert">{error}</p> : null}
        </>
      ) : null}
      {action === 'approve' ? <Consequence row={row} impact={impact} animate={fresh} /> : null}
      {action === 'reject' ? (
        <p className={g.rejected} role="status"><b>{REJECT_OUTCOME}</b> No change was made.</p>
      ) : null}
      {!action && !open ? <BlockedHold row={row} readOnly={readOnly} /> : null}
      {action ? (
        <div className={g.nextRow}>
          <button type="button" className={g.next} onClick={onNext}>{nextLabel}</button>
        </div>
      ) : null}
    </div>
  );
}

function BlockedHold({ row, readOnly }: { row: RowView; readOnly: boolean }) {
  const o = outcomeView(row.proposal, row.ledger);
  return (
    <p className={g.fine} role="status">
      {readOnly ? 'This review is read only.' : o ? `${o.label}${o.detail ? `. ${o.detail}` : ''}` : 'Nothing to decide here.'}
    </p>
  );
}

function ImpactPreview({ impact, row }: { impact: Impact; row: RowView }) {
  const n = impact.neighbour;
  return (
    <>
      <div className={g.impact}>
        <div className={g.impactCol}>
          <p className={g.impactTitle}>This block matches</p>
          <p className={g.impactBody}>
            Only <b>“{row.text}”</b>, exact match, in its own ad group.
            {' '}It has cost <span className={g.num}>{usd(impact.matchedCostCents || row.costCents)}</span> and brought <span className={g.num}>{row.qualifiedLeads}</span> qualified {row.qualifiedLeads === 1 ? 'lead' : 'leads'}.
          </p>
        </div>
        <div className={g.impactCol}>
          <p className={g.impactTitle}>It leaves alone</p>
          <p className={g.impactBody}>
            <span className={g.num}>{impact.untouched}</span> other {impact.untouched === 1 ? 'search' : 'searches'}.
            {n ? (
              <>
                {' '}Including <b>“{n.row.text}”</b>{n.shared.length ? <>, which also contains {n.shared.map((w) => `“${w}”`).join(' and ')}</> : null}, with <span className={g.num}>{n.row.qualifiedLeads}</span> qualified {n.row.qualifiedLeads === 1 ? 'lead' : 'leads'}.
              </>
            ) : null}
          </p>
        </div>
      </div>
      {impact.matched !== 1 || impact.leadsAtRisk > 0 ? (
        <p className={g.impactWarn} role="note">
          The simulation shows this block would catch {impact.matched} searches and {impact.leadsAtRisk} qualified leads. Check before approving.
        </p>
      ) : null}
    </>
  );
}

const STAGES = (row: RowView, impact: Impact): { label: string; text: string }[] => [
  { label: 'approved', text: 'Your approval is recorded.' },
  { label: 'rechecked', text: `Matches ${impact.matched} ${impact.matched === 1 ? 'search' : 'searches'}, ${impact.leadsAtRisk} qualified leads affected.` },
  { label: 'written', text: `Exact negative [${row.text}] added to the ad group.` },
  { label: 'read back', text: 'The ad group lists the negative.' },
];

/** approved, rechecked, written, read back, then the confirmed outcome. The same stages the backend applier records. */
function Consequence({ row, impact, animate }: { row: RowView; impact: Impact; animate: boolean }) {
  const stages = STAGES(row, impact);
  const confirmed = row.ledger?.outcome === 'confirmed';
  const outcome = outcomeView(row.proposal, row.ledger);
  const play = animate && motionAllowed();
  const [shown, setShown] = useState(play ? 0 : stages.length + 1);

  useEffect(() => {
    if (!play) return;
    const timers = [...Array(stages.length + 1)].map((_, i) => setTimeout(() => setShown(i + 1), 120 + i * 340));
    return () => timers.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [play]);

  const finished = shown > stages.length;
  return (
    <div className={g.after}>
      <ol className={g.log} aria-label="What happened">
        {stages.map((st, i) => (
          <li key={st.label} className={cx(g.logLine, i >= shown && g.logHide)}>
            <span>✓ {st.label}</span>
            <span>{st.text}</span>
          </li>
        ))}
        <li className={cx(g.logLine, g.logEnd, !finished && g.logHide)}>
          {confirmed ? 'Blocked (simulated)' : outcome ? outcome.label : 'Requested'}
        </li>
      </ol>
      <div aria-live="polite">
        <p className={cx(g.outcome, !finished && g.outcomeHide)}>{finished ? approveOutcome(impact) : ''}</p>
      </div>
      {STATIC_DEMO && finished ? <p className={g.simNote}>Simulated in this browser. No real ad account was changed.</p> : null}
    </div>
  );
}

function AskStep({ row, audit, turnId, accountId, readOnly, heading, onNavigate }: {
  row: RowView;
  audit: IntentAudit;
  turnId: string;
  accountId: string;
  readOnly: boolean;
  heading: React.RefObject<HTMLHeadingElement | null>;
  onNavigate: (turnId: string) => void;
}) {
  async function submit(answer: string): Promise<SubmitResult> {
    const res = await clientPost<{ turnId: string }>('/api/audits', {
      accountId,
      clarification: { queryId: row.queryId, answer: answer.trim(), turnId },
    });
    if (!res.ok) return { ok: false, error: res.error };
    if (!res.data?.turnId) return { ok: false, error: 'No new review was returned.' };
    return { ok: true, turnId: res.data.turnId };
  }

  return (
    <div className={g.stepCard}>
      <div className={g.stepHead}>
        <span className={cx(g.stamp, g.stamp_investigate)}>{VERDICT.investigate}</span>
        <Stats row={row} />
      </div>
      <h3 className={g.stepQuery} tabIndex={-1} ref={heading}>“{row.text}”</h3>
      <Why row={row} />
      <Evidence row={row} />
      <p className={g.fine}>Spot will not guess here. Your answer starts a new review of the same searches, and you will see how this verdict changes. It makes no change to an ad account.</p>
      <ClarifyAsk
        idp={`step-${row.queryId}`}
        question={row.question ?? ''}
        facts={audit.input.business.facts}
        readOnly={readOnly}
        submit={submit}
        onOpen={onNavigate}
      />
    </div>
  );
}
