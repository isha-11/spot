'use client';

import { useState } from 'react';
import type { Decision, LedgerEntry, Proposal } from '../lib/types';
import { clientPost } from './api';
import { EvidenceTable } from './EvidenceTable';
import { LedgerDetail } from './LedgerDetail';
import { StateBadge } from './Badge';
import { buildEditedPayload, changeTypeLabel, describeTarget, formatDateTime } from './format';

type Props = {
  proposal: Proposal;
  ledger?: LedgerEntry | null;
  decision?: Decision | null;
  readOnly?: boolean;
  onDecided?: () => void;
};

export function ProposalCard({ proposal, ledger, decision, readOnly, onDecided }: Props) {
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState(false);
  const [keyword, setKeyword] = useState(proposal.target?.keyword ?? '');
  const [matchType, setMatchType] = useState<string>(proposal.target?.matchType ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canDecide = !readOnly && proposal.state === 'awaiting_approval';
  const idp = `p-${proposal.id}`;

  async function submit(action: 'approve' | 'edit' | 'reject') {
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = { action };
    if (note.trim()) body.note = note.trim();
    if (action === 'edit') body.editedPayload = buildEditedPayload(proposal.target, { keyword, matchType });
    const res = await clientPost(`/api/proposals/${encodeURIComponent(proposal.id)}/decision`, body);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setEditing(false);
    onDecided?.();
  }

  return (
    <article className="card proposal" aria-labelledby={`${idp}-title`}>
      <header className="card-head">
        <h3 id={`${idp}-title`}>
          {changeTypeLabel(proposal.type)}: {describeTarget(proposal.target)}
        </h3>
        <StateBadge state={proposal.state} />
      </header>
      <p className="reason">{proposal.reason}</p>
      <EvidenceTable evidence={proposal.evidence} />
      {proposal.validatorNotes?.length ? (
        <div className="notes">
          <h4>Validator notes</h4>
          <ul>
            {proposal.validatorNotes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {decision ? (
        <p className="muted small">
          Decision: {decision.action}
          {decision.note ? ` — "${decision.note}"` : ''} ({formatDateTime(decision.createdAt)})
        </p>
      ) : null}
      {ledger ? <LedgerDetail entry={ledger} /> : null}

      {canDecide ? (
        <form
          className="actions"
          onSubmit={(e) => {
            e.preventDefault();
          }}
        >
          <label htmlFor={`${idp}-note`}>Note (optional)</label>
          <input id={`${idp}-note`} type="text" value={note} onChange={(e) => setNote(e.target.value)} disabled={busy} />
          {editing ? (
            <fieldset>
              <legend>Edit target</legend>
              <label htmlFor={`${idp}-kw`}>Keyword</label>
              <input id={`${idp}-kw`} type="text" value={keyword} onChange={(e) => setKeyword(e.target.value)} disabled={busy} />
              <label htmlFor={`${idp}-mt`}>Match type</label>
              <select id={`${idp}-mt`} value={matchType} onChange={(e) => setMatchType(e.target.value)} disabled={busy}>
                <option value="">unchanged</option>
                <option value="exact">exact</option>
                <option value="phrase">phrase</option>
                <option value="broad">broad</option>
              </select>
              <div className="row">
                <button type="button" onClick={() => submit('edit')} disabled={busy || !keyword.trim()}>
                  Submit edit
                </button>
                <button type="button" className="secondary" onClick={() => setEditing(false)} disabled={busy}>
                  Cancel edit
                </button>
              </div>
            </fieldset>
          ) : (
            <div className="row">
              <button type="button" onClick={() => submit('approve')} disabled={busy}>
                Approve
              </button>
              <button type="button" className="secondary" onClick={() => setEditing(true)} disabled={busy}>
                Edit
              </button>
              <button type="button" className="danger" onClick={() => submit('reject')} disabled={busy}>
                Reject
              </button>
            </div>
          )}
          {error ? (
            <p className="error-text" role="alert">
              {error}
            </p>
          ) : null}
        </form>
      ) : null}
    </article>
  );
}
