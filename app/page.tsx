'use client';

import Link from 'next/link';
import { useMemo, useRef, useState } from 'react';
import { showcaseFindings, showcaseInput } from '../lib/intent/showcase';
import { matchesNegative, simulateNegatives, type Negative, type NegativeMatchType } from '../lib/intent/matching';
import type { Decision } from '../lib/intent/contracts';
import { SpotMascot } from '../ui/mascot/SpotMascot';
import { TryButton } from '../components/TryButton';
import { VERDICT, VERDICT_MEANING } from '../components/verdicts';
import s from '../ui/styles/home.module.css';

const usd = (cents: number) =>
  (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

const FILTERS: Array<Decision | 'all'> = ['all', 'exclude', 'keep', 'mismatch', 'investigate', 'wait'];

const RULES: Array<{
  id: string;
  label: string;
  text: string;
  matchType: NegativeMatchType;
  plain: string;
}> = [
  {
    id: 'word',
    label: 'Block every search containing “free”',
    text: 'free',
    matchType: 'phrase',
    plain:
      'Any search with the word “free” in it is blocked, wherever it appears. Broad and quick, but the word means different things in different searches.',
  },
  {
    id: 'exact',
    label: 'Block only “free espresso machine for home”',
    text: 'free espresso machine for home',
    matchType: 'exact',
    plain: 'Only a search that is exactly this wording is blocked. Narrow and safe, but it will not catch a similar search worded differently.',
  },
];

export default function HomePage() {
  const input = useMemo(() => showcaseInput(), []);
  const findings = useMemo(() => showcaseFindings(), []);
  const rows = useMemo(
    () => findings.map((f) => ({ f, q: input.queries.find((x) => x.id === f.queryId)! })).filter((r) => r.q),
    [findings, input],
  );
  const [filter, setFilter] = useState<Decision | 'all'>('all');
  const [selected, setSelected] = useState(rows[0]?.q.id ?? '');
  const [ruleId, setRuleId] = useState(RULES[0]!.id);
  const detailRef = useRef<HTMLElement>(null);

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
  const choose = (id: string) => {
    setSelected(id);
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 52rem)').matches) {
      requestAnimationFrame(() => detailRef.current?.scrollIntoView({ block: 'start' }));
    }
  };

  const citeLabel = (id: string): { kind: string; text: string } => {
    const fact = input.business.facts.find((x) => x.id === id);
    if (fact) return { kind: 'What Northwind says', text: fact.text };
    const q = input.queries.find((x) => x.id === id);
    if (q) return { kind: 'The search', text: q.text };
    const ad = input.ads.find((x) => x.id === id);
    if (ad) return { kind: 'The ad', text: `${ad.headline}. ${ad.description}` };
    const page = input.pages.find((x) => x.id === id);
    if (page) return { kind: 'The page', text: page.title };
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
  const rule = RULES.find((r) => r.id === ruleId) ?? RULES[0]!;
  const negative: Negative = { text: rule.text, matchType: rule.matchType, scope: 'campaign', scopeId: campaignId };
  const sim = simulateNegatives(queryRows, [negative]);
  const hit = new Set(sim.affectedIds);

  const finFinding = rows.find((r) => r.f.decision === 'mismatch');
  const finAd = input.ads.find((a) => a.id === 'ad_financing');
  const finPage = finAd ? input.pages.find((p) => p.id === finAd.pageId) : undefined;
  const pageMentionsFinancing = finPage ? /financ/i.test(finPage.body) : false;

  const receiptBlock = rows.find((r) => r.q.id === 'q_free_espresso_machine_home')!;
  const receiptKeep = rows.find((r) => r.q.id === 'q_commercial_machine_free_installation')!;

  return (
    <div className={s.wrap}>
      <section className={s.hero} aria-labelledby="hero-h">
        <div className={s.heroText}>
          <p className={s.eyebrow}>Search ad review</p>
          <h1 id="hero-h" className={s.title}>
            Which searches are worth paying for?
          </h1>
          <p className={s.sub}>
            You pay when someone clicks your search ad. Spot checks what they typed against what you sell, the ad they saw
            and the page they reached. See which searches to block, which to keep and where the page needs work.
          </p>
          <div className={s.ctaRow}>
            <TryButton label="Try the demo" />
            <Link href="/how-it-works" className={s.ghost}>
              How it works
            </Link>
          </div>
          <p className={s.fine}>
            Fictional data. No account needed. <Link href="/stories">Choose another demo story</Link>.
          </p>
        </div>

        <figure className={s.receiptWrap}>
          <div className={s.receiptShadow}>
          <div className={s.receipt}>
            <p className={s.rHead}>Spot audit receipt</p>
            <p className={s.rSub}>
              {input.business.name} · 30 days to {longDate(input.asOf)}
            </p>
            <div className={s.rLine}>
              <div>
                <p className={s.rLabel}>Someone searched</p>
                <p className={s.rTerm}>“{receiptBlock.q.text}”</p>
                <p className={s.rNums}>
                  {usd(receiptBlock.q.costCents)} spent · {plural(receiptBlock.q.qualifiedLeads, 'qualified lead')}
                </p>
                <p className={s.rWhy}>Wants a free kitchen machine. Northwind sells only to businesses.</p>
              </div>
              <span className={`${s.stamp} ${s.stampBlock}`}>Block</span>
            </div>
            <div className={s.rLine}>
              <div>
                <p className={s.rLabel}>Someone else searched</p>
                <p className={s.rTerm}>“{receiptKeep.q.text}”</p>
                <p className={s.rNums}>
                  {usd(receiptKeep.q.costCents)} spent · {plural(receiptKeep.q.qualifiedLeads, 'qualified lead')}
                </p>
                <p className={s.rWhy}>Here “free” means Northwind’s free installation, offered to business buyers.</p>
              </div>
              <span className={`${s.stamp} ${s.stampKeep}`}>Keep</span>
            </div>
            <p className={s.rFoot}>
              Blocking “free” would also match the search that brought in {plural(receiptKeep.q.qualifiedLeads, 'qualified lead')}.
            </p>
          </div>
          </div>
          <div className={s.dog} aria-hidden="true">
            <SpotMascot size={150} />
          </div>
          <figcaption className="sr-only">Example receipt showing two Northwind searches with different verdicts.</figcaption>
        </figure>
      </section>

      <section className={s.steps} aria-label="What Spot compares">
        <div>
          <p className={s.stepNo}>1</p>
          <h2 className={s.stepH}>The search</h2>
          <p>What the person typed before clicking, how much those clicks cost and how many became qualified leads.</p>
        </div>
        <div>
          <p className={s.stepNo}>2</p>
          <h2 className={s.stepH}>Your business</h2>
          <p>Who you sell to, what you offer and what you do not. Spot only acts on facts you gave it.</p>
        </div>
        <div>
          <p className={s.stepNo}>3</p>
          <h2 className={s.stepH}>The ad and the page</h2>
          <p>What the ad promises and whether the page it opens actually says it.</p>
        </div>
      </section>

      <section className={s.section} aria-labelledby="audit-h">
        <p className={s.eyebrow}>Try it: Northwind Coffee</p>
        <h2 id="audit-h" className={s.h2}>
          Audit a month of Northwind’s searches
        </h2>
        <div className={s.briefing}>
          <p>
            <strong>Who they sell to.</strong> Northwind sells new commercial espresso machines to cafes, restaurants
            and offices in the United States. It does not sell home machines, training or jobs.
          </p>
          <p>
            <strong>What counts as a qualified lead.</strong> A sales enquiry that Northwind accepted as a genuine
            prospect, not just a click or a form fill.
          </p>
        </div>

        <dl className={s.stats}>
          <div>
            <dt>Spent in 30 days</dt>
            <dd>{usd(totalCents)}</dd>
            <dd className={s.statNote}>across {rows.length} searches</dd>
          </div>
          <div>
            <dt>Went to searches Spot says to block</dt>
            <dd className={s.statWarn}>{usd(exclCents)}</dd>
            <dd className={s.statNote}>
              {plural(excl.length, 'search', 'searches')}, {plural(exclLeads, 'qualified lead')}
            </dd>
          </div>
        </dl>
        <p className={s.fine}>
          These are historical figures: money already spent. They are not a forecast of what you would save.
        </p>

        <div className={s.filters} role="group" aria-label="Filter searches by Spot’s decision">
          {FILTERS.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={filter === d}
              className={`${s.chip} ${filter === d ? s.chipOn : ''}`}
              onClick={() => chooseFilter(d)}
            >
              {d === 'all' ? 'All searches' : VERDICT[d]}
              <span className={s.count}>{d === 'all' ? rows.length : rows.filter((r) => r.f.decision === d).length}</span>
            </button>
          ))}
        </div>
        <p className={s.filterNote}>{filter === 'all' ? 'Select any search to see why Spot decided what it did.' : VERDICT_MEANING[filter]}</p>

        <div className={s.audit}>
          <div className={s.listCard} id="audit-list">
            <table className={s.table} role="table">
              <caption className="sr-only">Search terms with spend, qualified leads and Spot’s decision</caption>
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">Search</th>
                  <th role="columnheader" scope="col" className={s.num}>Spent</th>
                  <th role="columnheader" scope="col" className={s.num}>Leads</th>
                  <th role="columnheader" scope="col">Decision</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {shown.map(({ f, q }) => {
                  const on = q.id === sel?.q.id;
                  return (
                    <tr key={q.id} role="row" className={on ? s.rowOn : undefined}>
                      <td role="cell">
                        <button type="button" className={s.termBtn} onClick={() => choose(q.id)} aria-pressed={on}>
                          {q.text}
                        </button>
                      </td>
                      <td role="cell" data-label="Spent" className={s.num}>{usd(q.costCents)}</td>
                      <td role="cell" data-label="Leads" className={s.num}>{q.qualifiedLeads}</td>
                      <td role="cell" className={s.decisionCell}>
                        <span className={`${s.verdict} ${s[`v_${f.decision}`]}`}>{VERDICT[f.decision]}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {sel ? (
            <aside className={s.detail} ref={detailRef} aria-live="polite" aria-label="Selected search">
              <p className={s.detailKicker}>
                <span className={`${s.verdict} ${s.verdictOnDark}`}>{VERDICT[sel.f.decision]}</span>
                <span>{VERDICT_MEANING[sel.f.decision]}</span>
              </p>
              <h3 className={s.detailTitle}>“{sel.q.text}”</h3>
              <dl className={s.facts}>
                <div><dt>Spent</dt><dd>{usd(sel.q.costCents)}</dd></div>
                <div><dt>Clicks</dt><dd>{sel.q.clicks}</dd></div>
                <div><dt>Qualified leads</dt><dd>{sel.q.qualifiedLeads}</dd></div>
                <div><dt>Days of data</dt><dd>{sel.q.daysObserved}</dd></div>
              </dl>
              <p className={s.reason}>{sel.f.reason}</p>
              {sel.f.question ? <p className={s.question}>Spot asks the owner: {sel.f.question}</p> : null}
              <p className={s.detailMini}>Evidence Spot used</p>
              <ul className={s.cite}>
                {sel.f.factIds.map((id) => {
                  const c = citeLabel(id);
                  return (
                    <li key={id}>
                      <span>{c.kind}</span>
                      {c.text}
                    </li>
                  );
                })}
              </ul>
              <a className={s.back} href="#audit-list">Back to the list</a>
            </aside>
          ) : null}
        </div>
      </section>

      {finAd && finPage ? (
        <section className={s.section} aria-labelledby="mismatch-h">
          <p className={s.eyebrow}>Not every bad result is bad traffic</p>
          <h2 id="mismatch-h" className={s.h2}>Right customer, wrong page</h2>
          <p className={s.lede}>
            Someone searched “{finFinding?.q.text}”. That is exactly who Northwind wants, and it offers financing. But
            look at where the ad sends them.
          </p>
          <div className={s.compare}>
            <article className={s.doc}>
              <p className={s.docLabel}>The ad promises</p>
              <p className={s.docHead}>{finAd.headline}</p>
              <p>{finAd.description}</p>
            </article>
            <span className={s.arrow} aria-hidden="true">→</span>
            <article className={`${s.doc} ${s.docBad}`}>
              <p className={s.docLabel}>The page it opens</p>
              <p className={s.docHead}>{finPage.title}</p>
              <p>{finPage.body}</p>
              <p className={s.docNote}>{pageMentionsFinancing ? 'Mentions financing.' : 'Never mentions financing.'}</p>
            </article>
          </div>
          <p className={s.verdictLine}>
            <span className={`${s.verdict} ${s.v_mismatch}`}>Fix the page</span> Blocking this search would turn away a
            buyer who fits. The fix is on the page, not in the keywords.
          </p>
        </section>
      ) : null}

      <section className={s.section} aria-labelledby="free-h">
        <p className={s.eyebrow}>Why blocking is risky</p>
        <h2 id="free-h" className={s.h2}>One word, two meanings</h2>
        <p className={s.lede}>
          Two of Northwind’s searches contain “free”. One is a wasted click and one brings in buyers. Choose how to block
          and see which searches it would match in this data.
        </p>
        <div className={s.rules} role="group" aria-label="How to block">
          {RULES.map((r) => (
            <button
              key={r.id}
              type="button"
              aria-pressed={r.id === ruleId}
              className={`${s.rule} ${r.id === ruleId ? s.ruleOn : ''}`}
              onClick={() => setRuleId(r.id)}
            >
              {r.label}
            </button>
          ))}
        </div>
        <p className={s.plain}>{rule.plain}</p>
        <div className={s.simGrid}>
          <ul className={s.simList}>
            {input.queries.map((q) => {
              const f = findings.find((x) => x.queryId === q.id);
              const blocked = hit.has(q.id);
              const wouldBlock = matchesNegative(queryRows.find((r) => r.id === q.id)!, negative);
              const collateral = wouldBlock && (f?.decision === 'keep' || f?.decision === 'mismatch' || q.qualifiedLeads > 0);
              return (
                <li key={q.id} className={`${s.simRow} ${collateral ? s.simBad : blocked ? s.simHit : ''}`}>
                  <span>{q.text}</span>
                  <span className={s.simState}>
                    {collateral
                      ? `Matched, had ${plural(q.qualifiedLeads, 'lead')}`
                      : blocked
                        ? 'Matched'
                        : 'Still runs'}
                  </span>
                </li>
              );
            })}
          </ul>
          <div className={s.simTotal} aria-live="polite">
            <p className={s.detailMini}>In this 30-day data, it matches</p>
            <p className={s.bigNum}>{plural(sim.affectedIds.length, 'search', 'searches')}</p>
            <p>{usd(sim.costCents)} spent on them</p>
            <p className={sim.qualifiedLeads > 0 ? s.bad : s.good}>
              {sim.qualifiedLeads > 0
                ? `It also matches searches that brought in ${plural(sim.qualifiedLeads, 'qualified lead')}.`
                : 'None of them had brought a qualified lead.'}
            </p>
            <p className={s.fine}>
              Based on the 30-day data above, using the matching rules Spot checks before proposing anything. An approximation of how ad platforms match.
            </p>
          </div>
        </div>
      </section>

      <section className={s.closing} aria-labelledby="try-h">
        <div>
          <h2 id="try-h" className={s.closeH}>See Spot work through the account</h2>
          <p>Fictional data and a practice ads account. Nothing is changed unless you approve it.</p>
        </div>
        <TryButton label="Try the demo" />
      </section>
    </div>
  );
}
