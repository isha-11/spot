'use client';

import { useId, useMemo, useState } from 'react';
import { leadsLabel, simulatePhrase, usd, type IntentAudit } from './intent-view';
import s from '../ui/styles/intent.module.css';

export function IntentSimulator({ audit, initial }: { audit: IntentAudit; initial: string }) {
  const id = useId();
  const [phrase, setPhrase] = useState(initial);
  const phraseSim = useMemo(() => simulatePhrase(audit, phrase, 'phrase'), [audit, phrase]);
  const exactSim = useMemo(() => simulatePhrase(audit, initial, 'exact'), [audit, initial]);

  return (
    <section className={s.sim} aria-labelledby={`${id}-h`}>
      <h4 className={s.subhead} id={`${id}-h`}>Preview a block</h4>
      <p className={s.fine}>
        A preview only. Nothing is sent to an ad account and no money is spent. The preview checks the whole campaign, so it shows more than an approval would change: approving a block applies only to this exact search in its group of ads.
      </p>
      <ul className={s.matchKey}>
        <li><b>Exact</b> blocks only this precise search.</li>
        <li><b>Phrase</b> blocks any search that contains your words, in order. It reaches further, so it can also catch searches that bring customers.</li>
      </ul>
      <label htmlFor={`${id}-p`} className={s.label}>Phrase to test</label>
      <input id={`${id}-p`} className={s.input} value={phrase} onChange={(e) => setPhrase(e.target.value)} spellCheck={false} />
      <div className={s.simGrid}>
        <SimCard kind="Phrase" title={phrase.trim() || '…'} sim={phraseSim} />
        <SimCard kind="Exact" title={initial} sim={exactSim} />
      </div>
    </section>
  );
}

function SimCard({ kind, title, sim }: { kind: string; title: string; sim: ReturnType<typeof simulatePhrase> }) {
  const n = sim.result.affectedIds.length;
  return (
    <div className={s.simCard}>
      <p className={s.simTitle}>
        <span className={s.kind}>{kind}</span> “{title}”
      </p>
      <p className={s.fine}>
        Would catch {n} {n === 1 ? 'search' : 'searches'} · spent so far {usd(sim.result.costCents)} · {leadsLabel(sim.result.qualifiedLeads)} so far
      </p>
      {sim.collateral.length > 0 ? (
        <div className={s.collateral} role="status">
          <strong>This would also block searches that brought leads</strong>
          <ul>
            {sim.collateral.map((c) => (
              <li key={c.id}>“{c.text}” · {c.qualifiedLeads} {c.qualifiedLeads === 1 ? 'lead' : 'leads'} · {usd(c.costCents)}</li>
            ))}
          </ul>
        </div>
      ) : (
        <p className={s.fine}>No searches with qualified leads would be blocked by mistake.</p>
      )}
      {sim.result.alreadyBlockedIds.length > 0 ? (
        <p className={s.fine}>{sim.result.alreadyBlockedIds.length} already blocked by existing negatives.</p>
      ) : null}
    </div>
  );
}
