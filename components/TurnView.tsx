'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Decision, LedgerEntry, Proposal, Turn, TurnEvent } from '../lib/types';
import { clientGet, clientPost } from './api';
import { Badge } from './Badge';
import { EventStream } from './EventStream';
import { ProposalCard } from './ProposalCard';
import { RELEVANT_REFETCH_EVENTS, formatCount, formatDateTime, formatUsd } from './format';

export type TurnPayload = {
  turn: Turn;
  proposals: Proposal[];
  decisions: Decision[];
  ledger: LedgerEntry[];
};

export function TurnView({ turnId, initial, initialError }: { turnId: string; initial: TurnPayload | null; initialError: string | null }) {
  const router = useRouter();
  const [data, setData] = useState<TurnPayload | null>(initial);
  const [error, setError] = useState<string | null>(initialError);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refetch = useCallback(async () => {
    const res = await clientGet<TurnPayload>(`/api/turns/${encodeURIComponent(turnId)}`);
    if (res.ok && res.data?.turn) {
      setData({
        turn: res.data.turn,
        proposals: res.data.proposals ?? [],
        decisions: res.data.decisions ?? [],
        ledger: res.data.ledger ?? [],
      });
      setError(null);
    } else if (!res.ok) {
      setError(res.error);
    }
  }, [turnId]);

  useEffect(() => {
    if (!initial) void refetch();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [initial, refetch]);

  const onEvent = useCallback(
    (e: TurnEvent) => {
      if (!RELEVANT_REFETCH_EVENTS.has(e.type)) return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void refetch(), 250);
    },
    [refetch],
  );

  async function newAudit() {
    if (!data) return;
    setStarting(true);
    setAuditError(null);
    const res = await clientPost<{ turnId: string }>('/api/audits', {
      accountId: data.turn.accountId,
      agentVersion: data.turn.agentVersion,
    });
    setStarting(false);
    if (!res.ok) {
      setAuditError(res.error);
      return;
    }
    if (res.data?.turnId) router.push(`/t/${res.data.turnId}`);
    else setAuditError('Audit created but no turn id was returned.');
  }

  const turn = data?.turn;
  const ledgerByProposal = new Map((data?.ledger ?? []).map((l) => [l.proposalId, l]));
  const decisionByProposal = new Map<string, Decision>();
  for (const d of data?.decisions ?? []) decisionByProposal.set(d.proposalId, d);

  return (
    <div className="split">
      <div className="pane">
        <h1>Audit</h1>
        {error && !data ? (
          <p className="error-text" role="alert">
            Could not load this turn: {error}
          </p>
        ) : null}
        {turn ? (
          <section className="card" aria-label="Turn summary">
            <header className="card-head">
              <h2>Turn summary</h2>
              <Badge tone={turn.status === 'completed' ? 'ok' : turn.status === 'failed' ? 'bad' : 'info'}>{turn.status}</Badge>
            </header>
            <dl className="summary-grid">
              <div><dt>Account</dt><dd><code>{turn.accountId}</code></dd></div>
              <div><dt>Agent version</dt><dd>{turn.agentVersion}</dd></div>
              <div><dt>Model</dt><dd>{turn.model ?? 'not yet assigned'}</dd></div>
              <div><dt>Cost</dt><dd>{formatUsd(turn.costUsd)}</dd></div>
              <div><dt>Tokens in</dt><dd>{formatCount(turn.tokensIn)}</dd></div>
              <div><dt>Tokens out</dt><dd>{formatCount(turn.tokensOut)}</dd></div>
              <div><dt>Created</dt><dd>{formatDateTime(turn.createdAt)}</dd></div>
              <div><dt>Completed</dt><dd>{turn.completedAt ? formatDateTime(turn.completedAt) : 'not yet'}</dd></div>
            </dl>
            <div className="row">
              <button type="button" onClick={newAudit} disabled={starting}>
                {starting ? 'Starting audit' : 'Start a new audit for this account'}
              </button>
            </div>
            {auditError ? (
              <p className="error-text" role="alert">
                {auditError}
              </p>
            ) : null}
            {error && data ? <p className="muted small">Last refresh failed: {error}</p> : null}
          </section>
        ) : null}

        <h2>Proposals</h2>
        {data && data.proposals.length === 0 ? (
          <p className="muted">
            {turn?.status === 'completed' || turn?.status === 'failed'
              ? 'Spot found nothing he was willing to propose.'
              : 'No proposals yet. Spot is still looking.'}
          </p>
        ) : null}
        {data?.proposals.map((p) => (
          <ProposalCard
            key={p.id}
            proposal={p}
            ledger={ledgerByProposal.get(p.id) ?? null}
            decision={decisionByProposal.get(p.id) ?? null}
            onDecided={() => void refetch()}
          />
        ))}
      </div>
      <div className="pane">
        <EventStream turnId={turnId} onEvent={onEvent} />
      </div>
    </div>
  );
}
