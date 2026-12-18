'use client';

import { useMemo, useState } from 'react';
import { showcaseFindings, showcaseInput } from '../lib/intent/showcase';
import { matchesNegative, simulateNegatives, type Negative, type NegativeMatchType } from '../lib/intent/matching';
import type { Decision } from '../lib/intent/contracts';
import { SpotMascot } from '../components/SpotMascot';
import { TryButton } from '../components/TryButton';
import s from './page.module.css';

const usd = (cents: number) =>
  (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });

const VERDICT: Record<Decision, string> = {
  exclude: 'Block',
  keep: 'Keep',
  mismatch: 'Fix page',
  investigate: 'Ask owner',
  wait: 'Wait',
};

const FILTERS: Array<Decision | 'all'> = ['all', 'exclude', 'keep', 'mismatch', 'investigate', 'wait'];

const PRESETS: Array<{ id: string; label: string; text: string; matchType: NegativeMatchType }> = [
  { id: 'phrase-free', label: 'phrase "free"', text: 'free', matchType: 'phrase' },
  { id: 'broad-free', label: 'broad free', text: 'free', matchType: 'broad' },
  { id: 'phrase-free-machine', label: 'phrase "free espresso machine"', text: 'free espresso machine', matchType: 'phrase' },
  { id: 'exact-home', label: 'exact "free espresso machine for home"', text: 'free espresso machine for home', matchType: 'exact' },
];

export default function HomePage() {
  const input = useMemo(() => showcaseInput(), []);
  const findings = useMemo(() => showcaseFindings(), []);
  const rows = useMemo(
    () =>
      findings.map((f) => ({ f, q: input.queries.find((x) => x.id === f.queryId)! })).filter((r) => r.q),
    [findings, input],
  );
  const [filter, setFilter] = useState<Decision | 'all'>('all');
  const [selected, setSelected] = useState(rows[0]?.q.id ?? '');
  const [presetId, setPresetId] = useState('phrase-free');

  const totalCents = rows.reduce((a, r) => a + r.q.costCents, 0);
  const excl = rows.filter((r) => r.f.decision === 'exclude');
  const exclCents = excl.reduce((a, r) => a + r.q.costCents, 0);
  const exclLeads = excl.reduce((a, r) => a + r.q.qualifiedLeads, 0);
  const shown = rows.filter((r) => filter === 'all' || r.f.decision === filter);
  const sel = shown.find((r) => r.q.id === selected) ?? shown[0];
  const chooseFilter = (d: Decision | 'all') => {
    setFilter(d);
    const first = rows.find((r) => d === 'all' || r.f.decision === d);
    if (first) setSelected(first.q.id);
  };
  const citeLabel = (id: string): { kind: string; text: string } => {
    const fact = input.business.facts.find((x) => x.id === id);
    if (fact) return { kind: 'Business fact', text: fact.text };
    const q = input.queries.find((x) => x.id === id);
    if (q) return { kind: 'Search term', text: q.text };
    const ad = input.ads.find((x) => x.id === id);
    if (ad) return { kind: 'Ad', text: ad.headline };
    const page = input.pages.find((x) => x.id === id);
    if (page) return { kind: 'Page', text: page.title };
    return { kind: 'Source', text: id };
  };

  const campaignId = input.business.id;
  const queryRows = input.queries.map((q) => ({
    id: q.id,
    text: q.text,
    adGroupId: q.adGroupId,
    campaignId,
    costCents: q.costCents,
    qualifiedLeads: q.qualifiedLeads,
  }));
  const preset = PRESETS.find((p) => p.id === presetId) ?? PRESETS[0]!;
  const negative: Negative = { text: preset.text, matchType: preset.matchType, scope: 'campaign', scopeId: campaignId };
  const sim = simulateNegatives(queryRows, [negative]);
  const hit = new Set(sim.affectedIds);

  const finFinding = rows.find((r) => r.f.decision === 'mismatch');
  const finAd = input.ads.find((a) => a.id === 'ad_financing');
  const finPage = finAd ? input.pages.find((p) => p.id === finAd.pageId) : undefined;
  const pageMentionsFinancing = finPage ? /financ/i.test(finPage.body) : false;
  const wrongExample = rows.find((r) => r.q.id === 'q_free_espresso_machine_home');

  return (
    <div className={s.wrap}>
      <section className={s.lead} aria-labelledby="audit-h">
        <div className={s.leadText}>
          <p className={s.kicker}>Spot, intent auditor</p>
          <h1 id="audit-h" className={s.title}>
            {rows.length} search terms, {usd(totalCents)} spent. {usd(exclCents)} went to people Northwind cannot serve.
          </h1>
          <p className={s.sub}>
            Synthetic preview: Northwind Coffee, 30 days to {input.asOf}, sells new commercial espresso equipment in the
            United States. Spot sorts every term by what the searcher wants and what the business and its page can
            deliver.
          </p>
          <div className={s.heroCta}>
            <TryButton />
            <p className={s.fine}>Opens a sandbox turn on a mock ads account. Nothing is applied until you approve it.</p>
          </div>
        </div>
        <div className={s.mascot}>
          <SpotMascot size={170} />
        </div>
      </section>

      <section className={s.audit} aria-label="Audit receipt">
        <div className={s.receipt}>
          <div className={s.receiptHead}>
            <span>Audit receipt</span>
            <span>{input.business.name} / last 30 days</span>
          </div>
          <div className={s.filters} role="group" aria-label="Filter by verdict">
            {FILTERS.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={filter === d}
                className={`${s.chip} ${filter === d ? s.chipOn : ''}`}
                onClick={() => chooseFilter(d)}
              >
                {d === 'all' ? 'All' : VERDICT[d]}
                <span className={s.count}>{d === 'all' ? rows.length : rows.filter((r) => r.f.decision === d).length}</span>
              </button>
            ))}
          </div>
          <table className={s.table}>
            <caption className="sr-only">Search terms with spend, qualified leads and Spot verdict</caption>
            <thead>
              <tr>
                <th scope="col">Search term</th>
                <th scope="col" className={s.num}>Spend</th>
                <th scope="col" className={s.num}>Leads</th>
                <th scope="col">Verdict</th>
              </tr>
            </thead>
            <tbody>
              {shown.map(({ f, q }) => (
                <tr key={q.id} className={q.id === sel?.q.id ? s.rowOn : undefined}>
                  <td>
                    <button type="button" className={s.termBtn} onClick={() => setSelected(q.id)} aria-pressed={q.id === sel?.q.id}>
                      {q.text}
                    </button>
                  </td>
                  <td className={s.num}>{usd(q.costCents)}</td>
                  <td className={s.num}>{q.qualifiedLeads}</td>
                  <td>
                    <span className={`${s.verdict} ${s[`v_${f.decision}`]}`}>{VERDICT[f.decision]}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className={s.tally}>
            Block verdicts: {excl.length} terms, {usd(exclCents)} spent, {exclLeads} qualified leads. This is spend already
            incurred over the window. It is not a forecast of savings.
          </p>
        </div>

        {sel ? (
          <aside className={s.detail} aria-live="polite" aria-label="Selected term">
            <p className={s.kicker}>{VERDICT[sel.f.decision]}</p>
            <h2 className={s.detailTitle}>{sel.q.text}</h2>
            <dl className={s.facts}>
              <div><dt>Spend</dt><dd>{usd(sel.q.costCents)}</dd></div>
              <div><dt>Clicks</dt><dd>{sel.q.clicks}</dd></div>
              <div><dt>Qualified leads</dt><dd>{sel.q.qualifiedLeads}</dd></div>
              <div><dt>Days observed</dt><dd>{sel.q.daysObserved}</dd></div>
            </dl>
            <p>{sel.f.reason}</p>
            {sel.f.question ? <p className={s.question}>Question for the owner: {sel.f.question}</p> : null}
            <p className={s.mini}>Evidence cited</p>
            <ul className={s.cite}>
              {sel.f.factIds.map((id) => {
                const c = citeLabel(id);
                return (
                  <li key={id}>
                    <span>{c.kind}</span> {c.text}
                  </li>
                );
              })}
            </ul>
          </aside>
        ) : null}
      </section>

      <section className={s.section} aria-labelledby="two-h">
        <h2 id="two-h" className={s.h2}>Two different problems</h2>
        <p className={s.lede}>Spot does not treat every poor result as bad traffic. Sometimes the searcher is right and the destination is wrong.</p>
        <div className={s.pair}>
          <article className={s.panel}>
            <p className={s.tag}>Wrong traffic</p>
            <h3 className={s.h3}>Someone wanted a free home machine</h3>
            <p className={s.cell}><span>Searched</span> {wrongExample?.q.text}</p>
            <p className={s.cell}><span>Business fact</span> {input.business.facts.find((f) => f.id === 'f_no_residential')?.text}</p>
            <p className={s.cell}><span>Result</span> {wrongExample ? `${usd(wrongExample.q.costCents)} spent, ${wrongExample.q.qualifiedLeads} qualified leads.` : ''}</p>
            <p className={s.action}>Action: propose a negative keyword.</p>
          </article>
          <article className={`${s.panel} ${s.panelAlt}`}>
            <p className={s.tag}>Right customer, wrong destination</p>
            <h3 className={s.h3}>The ad promises financing</h3>
            {finAd && finPage ? (
              <>
                <p className={s.cell}><span>Searched</span> {finFinding?.q.text}</p>
                <div className={s.versus}>
                  <div>
                    <p className={s.mini}>Ad</p>
                    <p className={s.quote}><strong>{finAd.headline}</strong><br />{finAd.description}</p>
                  </div>
                  <div>
                    <p className={s.mini}>Page the ad opens</p>
                    <p className={s.quote}><strong>{finPage.title}</strong><br />{finPage.body}</p>
                  </div>
                </div>
                <p className={s.cell}>
                  <span>Check</span> The page text {pageMentionsFinancing ? 'mentions' : 'does not mention'} financing, though Northwind offers it.
                </p>
              </>
            ) : null}
            <p className={s.action}>Action: fix the page. Blocking this term would turn away a fitting buyer.</p>
          </article>
        </div>
      </section>

      <section className={s.section} aria-labelledby="free-h">
        <h2 id="free-h" className={s.h2}>Matching decides the collateral</h2>
        <p className={s.lede}>
          The word free appears in a term Northwind should block and in one it should keep. Pick a negative and see which
          terms it would stop, using the same matching rules the validator uses.
        </p>
        <div className={s.presets} role="group" aria-label="Negative keyword to test">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={p.id === presetId}
              className={`${s.chip} ${p.id === presetId ? s.chipOn : ''}`}
              onClick={() => setPresetId(p.id)}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className={s.simGrid}>
          <ul className={s.simList}>
            {input.queries.map((q) => {
              const f = findings.find((x) => x.queryId === q.id);
              const blocked = hit.has(q.id);
              const wouldBlock = matchesNegative(queryRows.find((r) => r.id === q.id)!, negative);
              const collateral = wouldBlock && (f?.decision === 'keep' || f?.decision === 'mismatch' || q.qualifiedLeads > 0);
              return (
                <li key={q.id} className={`${s.simRow} ${blocked ? s.simHit : ''} ${collateral ? s.simBad : ''}`}>
                  <span>{q.text}</span>
                  <span className={s.simState}>
                    {collateral ? 'Blocked, collateral' : blocked ? 'Blocked' : 'Still serves'}
                  </span>
                </li>
              );
            })}
          </ul>
          <div className={s.simTotal}>
            <p className={s.mini}>Historical effect of this negative</p>
            <p className={s.big}>{sim.affectedIds.length} terms, {usd(sim.costCents)}</p>
            <p className={sim.qualifiedLeads > 0 ? s.bad : s.good}>
              Queries that generated {sim.qualifiedLeads} qualified leads would have matched.
            </p>
            <p className={s.fine}>
              Counts are from the 30 day window. Matching is an approximation of Google Ads negative keyword rules: exact
              means identical, phrase means the words in order, broad means all words in any order.
            </p>
          </div>
        </div>
      </section>

      <section className={s.cta} aria-labelledby="try-h">
        <div>
          <h2 id="try-h" className={s.h2}>Open the same account in a sandbox</h2>
          <p className={s.lede}>
            This creates a sandbox turn on a mock ads account. Nothing touches a real account, and nothing is applied
            until you approve it.
          </p>
          <TryButton />
        </div>
      </section>
    </div>
  );
}
