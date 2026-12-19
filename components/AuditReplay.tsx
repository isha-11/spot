'use client';

import { useState } from 'react';
import { simulateNegatives } from '../lib/intent/matching';
import { showcaseInput } from '../lib/intent/showcase';
import { useBelow, useReveal, type RevealState } from './useReveal';
import s from '../ui/styles/audit-replay.module.css';

const account = showcaseInput();
const query = account.queries.find(q => q.id === 'q_refurbished_commercial_machine')!;
const impact = simulateNegatives(
  account.queries.map(q => ({ ...q, campaignId: account.business.id })),
  [{ text: query.text, matchType: 'exact', scope: 'adGroup', scopeId: query.adGroupId }],
);

type Entry = [event: string, detail: string, tone?: 'pause' | 'stop' | 'done'];

function EventLine({ entry, index, group }: { entry: Entry; index: number; group?: RevealState }) {
  const own = useReveal<HTMLLIElement>({ enabled: !group });
  const [name, detail, tone] = entry;
  return (
    <li ref={own.ref} data-reveal={group ?? own.state} data-tone={tone}
      style={{ animationDelay: group === 'play' ? `${index * 560}ms` : '0ms' }}>
      <span className={s.index}>ev#{String(index + 1).padStart(3, '0')}</span>
      <div><strong>{name}</strong><span>{detail}</span></div>
    </li>
  );
}

export function AuditReplay() {
  const [sells, setSells] = useState(false);
  const [decision, setDecision] = useState<'approve' | 'reject' | null>('approve');
  const [example, setExample] = useState(true);
  const [timeout, setTimeoutFault] = useState(true);
  const [run, setRun] = useState(0);
  const stacked = useBelow(52);
  const log = useReveal<HTMLOListElement>({ enabled: example && !stacked });
  const entries: Entry[] = [
    ['model.response', 'decision=investigate · No fact covers refurbished units.', 'pause'],
    ['audit.requested', `facts=v2 · owner_answer=${sells ? 'yes' : 'no'} · Re-run with the new fact.`],
  ];
  if (sells) {
    entries.push(['model.response', 'decision=mismatch · The page only lists new machines.', 'stop'],
      ['turn.completed', 'proposals=0 · Fix the page. No block.', 'stop']);
  } else {
    entries.push(
      ['model.response', 'decision=exclude · Owner confirmed new machines only.'],
      ['proposal.created', `matchType=exact · matched=${impact.affectedIds.length} · qualifiedLeads=${impact.qualifiedLeads}`],
    );
    if (decision === 'approve') {
      entries.push(
        ['proposal.decision', 'approved · add_negative_keyword'],
        ['apply.started', `adGroupId: ${query.adGroupId}`],
      );
      if (timeout) entries.push(['apply.attempt', 'attempt=1 · key=nw-41 · Response lost after write. Retry.', 'pause']);
      entries.push(
        ['apply.attempt', `attempt=${timeout ? 2 : 1} · key=nw-41 · Revalidated, ${timeout ? 'prior write reused' : 'write accepted'}.`],
        ['apply.confirmed', 'Read-back matched keyword, match type and ad group.', 'done'],
        ['ledger.updated', 'outcome=confirmed · 1 exact negative', 'done'],
      );
    } else {
      entries.push(decision === 'reject'
        ? ['proposal.decision', 'rejected · No write to the ad account.', 'stop']
        : ['turn.completed', 'state=awaiting_approval · No write yet.', 'pause']);
    }
  }
  function answer(value: boolean) {
    setExample(false);
    setSells(value);
    setDecision(null);
  }
  return (
    <section className={s.section} aria-labelledby="audit-heading">
      <p className={s.label}>Intent audit · Execution trace</p>
      <h2 id="audit-heading">From search to confirmed negative keyword</h2>
      <div className={s.workspace}>
        <div className={s.controls}>
          <p className={s.query}>“{query.text}”</p>
          <p className={s.stats}>{query.clicks} clicks · ${query.costCents / 100} spent · {query.qualifiedLeads} qualified leads</p>
          <fieldset>
            <legend>Does Northwind sell refurbished machines?</legend>
            <button aria-pressed={!sells} onClick={() => answer(false)}>No, new only</button>
            <button aria-pressed={sells} onClick={() => answer(true)}>Yes</button>
          </fieldset>
          {!sells && <fieldset>
            <legend>Block only this search in this ad group?</legend>
            <button aria-pressed={decision === 'approve'} onClick={() => { setExample(false); setDecision('approve'); }}>Approve block</button>
            <button className={s.reject} aria-pressed={decision === 'reject'} onClick={() => { setExample(false); setDecision('reject'); }}>Reject</button>
          </fieldset>}
          {!sells && decision === 'approve' && (
            <label className={s.fault}>
              <input type="checkbox" checked={timeout} onChange={e => { setExample(false); setTimeoutFault(e.target.checked); }} />
              Simulate a lost API response
            </label>
          )}
          <p className={s.status} aria-live="polite">Simulation · {sells ? 'Fix the page' : decision === 'approve'
            ? `${timeout ? '2 attempts' : '1 attempt'} · 1 exact negative confirmed` : decision === 'reject' ? 'Rejected' : 'Awaiting approval'}</p>
          <div className={s.storage}>
            <strong>Postgres · Crash recovery</strong>
            <p>A replacement worker can reuse the saved <code>model.response</code>. Write retries use the same idempotency key.</p>
          </div>
        </div>
        <div className={s.log}>
          <div className={s.bar}>
            <strong>Durable Turn Log — Northwind Coffee (synthetic)</strong>
            <button onClick={() => { setSells(false); setDecision('approve'); setTimeoutFault(true); setExample(true); setRun(n => n + 1); log.rearm(); }}>
              <span aria-hidden="true">↻</span> Replay
            </button>
          </div>
          <ol key={run} ref={log.ref}>
            {entries.map((entry, index) => (
              <EventLine key={`${index}-${entry[0]}`} entry={entry} index={index}
                group={!example ? 'settled' : stacked ? undefined : log.state} />
            ))}
          </ol>
          <p>Selected events across two turns. This browser replay uses scripted answers and simulated writes.</p>
        </div>
      </div>
    </section>
  );
}
