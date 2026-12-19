'use client';

import { useId, useMemo, useState } from 'react';
import { leadsLabel, simulatePhrase, usd, type IntentAudit } from './intent-view';
import s from './intent.module.css';

export function IntentSimulator({ audit, initial }: { audit: IntentAudit; initial: string }) {
  const id = useId();
  const [phrase, setPhrase] = useState(initial);
  const phraseSim = useMemo(() => simulatePhrase(audit, phrase, 'phrase'), [audit, phrase]);
  const exactSim = useMemo(() => simulatePhrase(audit, initial, 'exact'), [audit, initial]);

  return (
    <section className={s.sim} aria-labelledby={`${id}-h`}>
      <h4 className={s.subhead} id={`${id}-h`}>Try a block before deciding</h4>
      <p className={s.fine}>
        A what-if only. Nothing is sent to an ad account and no money is spent. Compare two ways to block:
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
