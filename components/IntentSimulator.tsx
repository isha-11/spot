'use client';

import { useId, useMemo, useState } from 'react';
import { simulatePhrase, usd, type IntentAudit } from './intent-view';
import s from './intent.module.css';

export function IntentSimulator({ audit, initial }: { audit: IntentAudit; initial: string }) {
  const id = useId();
  const [phrase, setPhrase] = useState(initial);
  const phraseSim = useMemo(() => simulatePhrase(audit, phrase, 'phrase'), [audit, phrase]);
  const exactSim = useMemo(() => simulatePhrase(audit, initial, 'exact'), [audit, initial]);

  return (
    <section className={s.sim} aria-label="What-if simulation">
      <h4 className={s.subhead}>What if you blocked it?</h4>
      <p className={s.fine}>A what-if only. Nothing here is sent to your account; nothing runs from this box.</p>
      <label htmlFor={`${id}-p`} className={s.label}>Try a phrase</label>
      <input id={`${id}-p`} className={s.input} value={phrase} onChange={(e) => setPhrase(e.target.value)} spellCheck={false} />
      <div className={s.simGrid}>
        <SimCard title={`Your phrase: “${phrase.trim() || '…'}”`} sim={phraseSim} />
        <SimCard title={`Exact: “${initial}”`} sim={exactSim} />
      </div>
    </section>
  );
}

function SimCard({ title, sim }: { title: string; sim: ReturnType<typeof simulatePhrase> }) {
  const n = sim.result.affectedIds.length;
  return (
    <div className={s.simCard}>
      <p className={s.simTitle}>{title}</p>
      <p className={s.fine}>
        Would catch {n} {n === 1 ? 'search' : 'searches'} · spent so far {usd(sim.result.costCents)} · {sim.result.qualifiedLeads} qualified {sim.result.qualifiedLeads === 1 ? 'lead' : 'leads'} so far
      </p>
      {sim.collateral.length > 0 ? (
        <div className={s.collateral} role="status">
          <strong>Collateral: also catches searches that brought leads</strong>
          <ul>
            {sim.collateral.map((c) => (
              <li key={c.id}>“{c.text}” · {c.qualifiedLeads} {c.qualifiedLeads === 1 ? 'lead' : 'leads'} · {usd(c.costCents)}</li>
            ))}
          </ul>
        </div>
      ) : (
        <p className={s.fine}>No collateral on searches with qualified leads.</p>
      )}
      {sim.result.alreadyBlockedIds.length > 0 ? (
        <p className={s.fine}>{sim.result.alreadyBlockedIds.length} already blocked by existing negatives.</p>
      ) : null}
    </div>
  );
}
