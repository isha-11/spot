'use client';

import { useState } from 'react';
import { clientPost, STATIC_DEMO } from './api';
import { ClarifyAsk, type SubmitResult } from './ClarifyAsk';
import { IntentSimulator } from './IntentSimulator';
import { canDecide, isAlreadyBlocked, leadsLabel, outcomeView, usd, type IntentAudit, type RowView } from './intent-view';
import s from '../ui/styles/intent.module.css';

const DECISION_WORD: Record<string, string> = { approve: 'approved', reject: 'rejected', edit: 'edited' };

type Props = {
  row: RowView;
  audit: IntentAudit;
  turnId: string;
  accountId: string;
  readOnly: boolean;
  onChanged: () => void;
  onNavigate: (turnId: string) => void;
};

export function IntentRow({ row, audit, turnId, accountId, readOnly, onChanged, onNavigate }: Props) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idp = `r-${row.queryId}`;
  const already = isAlreadyBlocked(row);
  const outcome = outcomeView(row.proposal, row.ledger);
  const adCited = row.adId !== null && row.citations.some((c) => c.id === row.adId);
  const pageCited = row.pageId !== null && row.citations.some((c) => c.id === row.pageId);

  async function decide(action: 'approve' | 'reject') {
    if (!row.proposal) return;
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = { action };
    if (note.trim()) body.note = note.trim();
    const res = await clientPost(`/api/proposals/${encodeURIComponent(row.proposal.id)}/decision`, body);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    onChanged();
  }

  async function clarify(answer: string): Promise<SubmitResult> {
    const res = await clientPost<{ turnId: string }>('/api/audits', {
      accountId,
      clarification: { queryId: row.queryId, answer: answer.trim(), turnId },
    });
    if (!res.ok) return { ok: false, error: res.error };
    if (!res.data?.turnId) return { ok: false, error: 'No new review was returned.' };
    return { ok: true, turnId: res.data.turnId };
  }

  return (
    <li className={s.row} id={idp}>
      <div className={s.rowHead}>
        <h4 className={s.query} id={`${idp}-t`}>“{row.text}”</h4>
        <p className={s.stats}>
          <span><b>{usd(row.costCents)}</b> spent so far</span>
          <span><b>{row.qualifiedLeads}</b> qualified {row.qualifiedLeads === 1 ? 'lead' : 'leads'} so far</span>
        </p>
      </div>
      {already ? (
        <p className={s.why}><span className={s.whyLabel}>Already blocked</span> An existing negative keyword in your account already stops this search, so there is nothing to answer or approve.</p>
      ) : null}
      {!already && row.reason ? (
        <p className={s.why}><span className={s.whyLabel}>Why</span> {row.reason}</p>
      ) : null}
      {!already && row.blockedReason ? (
        <p className={s.blocked} role="status">Held back by a safety check: {row.blockedReason}</p>
      ) : null}
      {outcome ? (
        <p className={`${s.pill} ${s[`tone_${outcome.tone}`]}`} role="status">
          {outcome.label}
          {outcome.detail ? <span className={s.pillDetail}> · {outcome.detail}</span> : null}
          {STATIC_DEMO ? <span className={s.pillDetail}> · Simulated, no account changed.</span> : null}
        </p>
      ) : null}
      {row.decisionRecord ? (
        <p className={s.fine}>Your decision: {DECISION_WORD[row.decisionRecord.action] ?? row.decisionRecord.action}{row.decisionRecord.note ? `. Note: “${row.decisionRecord.note}”` : ''}</p>
      ) : null}

      {row.decision === 'investigate' && row.question && !already ? (
        <ClarifyAsk idp={idp} question={row.question} facts={audit.input.business.facts} readOnly={readOnly} submit={clarify} onOpen={onNavigate} />
      ) : null}

      {canDecide(row, readOnly) ? (
        <div className={s.decide} role="group" aria-labelledby={`${idp}-t`}>
          <p className={s.scope}>Only this exact search in this group of ads.</p>
          <div className={s.actions}>
            <button type="button" className={s.btn} onClick={() => decide('approve')} disabled={busy}>Approve block</button>
            <button type="button" className={s.btnGhost} onClick={() => decide('reject')} disabled={busy}>Reject</button>
          </div>
        </div>
      ) : null}

      <button type="button" className={s.link} aria-expanded={open} aria-controls={`${idp}-more`} onClick={() => setOpen(!open)}>
        {open ? 'Hide evidence and impact' : 'View evidence and impact'}
      </button>
      {open ? (
        <div id={`${idp}-more`} className={s.more}>
          <p className={s.impact}>
            <span>{row.clicks} clicks</span>
            <span>{row.daysObserved} days observed</span>
            <span>{usd(row.costCents)} spent so far</span>
            <span>{leadsLabel(row.qualifiedLeads)} so far</span>
          </p>
          {row.citations.length > 0 ? (
            <>
              <h5 className={s.subhead}>Why Spot thinks so</h5>
              <ul className={s.cites}>
                {row.citations.map((c) => (
                  <li key={c.id}><span className={s.cite}>{c.label}</span> {c.body}</li>
                ))}
              </ul>
            </>
          ) : null}
          {row.ad && !adCited ? <p className={s.fine}><b>Ad shown:</b> {row.ad.headline}{row.ad.description ? ` — ${row.ad.description}` : ''}</p> : null}
          {row.page && !pageCited ? <p className={s.fine}><b>Landing page:</b> {row.page.title}{row.page.body ? ` — ${row.page.body}` : ''}</p> : null}
          {canDecide(row, readOnly) && !STATIC_DEMO ? (
            <>
              <label htmlFor={`${idp}-n`} className={s.label}>Note for your decision (optional)</label>
              <input id={`${idp}-n`} className={s.input} value={note} onChange={(e) => setNote(e.target.value)} disabled={busy} />
            </>
          ) : null}
          <IntentSimulator audit={audit} initial={row.text} />
        </div>
      ) : null}
      {error ? <p className={s.error} role="alert">{error}</p> : null}
    </li>
  );
}
