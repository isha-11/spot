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

type Entry = [string, string, tone?: 'pause' | 'stop' | 'done'];

function EventLine({ entry, index, group }: { entry: Entry; index: number; group?: RevealState }) {
  const own = useReveal<HTMLLIElement>({ enabled: !group });
  const [name, detail, tone] = entry;
  return (
    <li ref={own.ref} data-reveal={group ?? own.state} data-tone={tone}
      style={{ animationDelay: group === 'play' ? `${index * 560}ms` : '0ms' }}>
      <span className={s.index}>0{index + 1}</span>
      <div><strong>{name}</strong><span>{detail}</span></div>
    </li>
  );
}

export function AuditReplay() {
  const [sells, setSells] = useState(false);
  const [decision, setDecision] = useState<'approve' | 'reject' | null>('approve');
  const [example, setExample] = useState(true);
  const [run, setRun] = useState(0);
  const stacked = useBelow(52);
  const log = useReveal<HTMLOListElement>({ enabled: example && !stacked });
  const entries: Entry[] = [
    ['Ask the owner', 'The catalog only lists new machines.', 'pause'],
    ['Save the answer', `Business facts v2 · ${sells ? 'Refurbished units sold' : 'New machines only'}`],
  ];
  if (sells) {
    entries.push(['Fix the page', 'The buyer qualifies. Show refurbished options on the landing page.', 'stop']);
  } else {
    entries.push(['Check the exact match', `${impact.affectedIds.length} search · ${impact.qualifiedLeads} past qualified leads · 1 ad group`]);
    if (decision === 'approve') {
      entries.push(
        ['Approval recorded', `Exact match · ${query.adGroupId}`],
        ['Recheck and write', 'Scope unchanged. Added one exact negative.'],
        ['Confirmed', 'Read-back matched the keyword, match type and ad group.', 'done'],
      );
    } else {
      entries.push(decision === 'reject'
        ? ['Rejected', 'The ad can still appear for this search.', 'stop']
        : ['Awaiting approval', 'No changes until you decide.', 'pause']);
    }
  }
  function answer(value: boolean) {
    setExample(false);
    setSells(value);
    setDecision(null);
  }
  return (
    <section className={s.section} aria-labelledby="audit-heading">
      <p className={s.label}>Northwind Coffee · Synthetic audit</p>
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
          <p className={s.status} aria-live="polite">
            {example ? 'Simulated approval · One exact negative confirmed.' : `${entries.at(-1)![0]} · No live account changes.`}
          </p>
        </div>
        <div className={s.log}>
          <div className={s.bar}>
            <strong>Durable turn log</strong>
            <button onClick={() => { setSells(false); setDecision('approve'); setExample(true); setRun(n => n + 1); log.rearm(); }}>
              <span aria-hidden="true">↻</span> Replay
            </button>
          </div>
          <ol key={run} ref={log.ref}>
            {entries.map((entry, index) => (
              <EventLine key={entry[0]} entry={entry} index={index}
                group={!example ? 'settled' : stacked ? undefined : log.state} />
            ))}
          </ol>
          <p>In the full app, Postgres saves each step so a replacement worker can resume after a crash. This replay runs in your browser.</p>
        </div>
      </div>
    </section>
  );
}
