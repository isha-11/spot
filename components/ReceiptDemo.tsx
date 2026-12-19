'use client';

import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { showcaseInput } from '../lib/intent/showcase';
import { simulateNegatives, type Negative, type NegativeMatchType } from '../lib/intent/matching';
import { SpotMascot } from '../ui/mascot/SpotMascot';
import s from '../ui/styles/receipt-demo.module.css';

type Rule = {
  id: string;
  title: string;
  detail: string;
  text: string;
  matchType: NegativeMatchType;
};

const RULES: Rule[] = [
  { id: 'word', title: 'Broad rule', detail: 'Block every search with “free”', text: 'free', matchType: 'phrase' },
  { id: 'exact', title: 'Spot’s exact rule', detail: 'Block only “free espresso machine for home”', text: 'free espresso machine for home', matchType: 'exact' },
];

const SHOWN_IDS = ['q_commercial_machine_free_installation', 'q_free_espresso_machine_home'] as const;

const usd = (cents: number) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function Highlight({ text }: { text: string }) {
  const parts = text.split(/(free)/gi);
  return (
    <>
      {parts.map((p, i) =>
        /^free$/i.test(p) ? (
          <mark key={i} className={s.free}>
            {p}
          </mark>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </>
  );
}

export function ReceiptDemo() {
  const input = useMemo(() => showcaseInput(), []);
  const rootRef = useRef<HTMLElement>(null);
  const [armed, setArmed] = useState(false);
  const [canAnimate, setCanAnimate] = useState(false);
  const [run, setRun] = useState(0);

  const campaignId = input.business.id;
  const queryRows = useMemo(
    () =>
      input.queries.map((q) => ({
        id: q.id,
        text: q.text,
        adGroupId: q.adGroupId,
        campaignId,
        costCents: q.costCents,
        qualifiedLeads: q.qualifiedLeads,
      })),
    [input, campaignId],
  );

  const shown = SHOWN_IDS.map((id) => queryRows.find((q) => q.id === id)).filter((q): q is (typeof queryRows)[number] => !!q);

  const results = RULES.map((rule) => {
    const negative: Negative = { text: rule.text, matchType: rule.matchType, scope: 'campaign', scopeId: campaignId };
    const sim = simulateNegatives(queryRows, [negative]);
    return { rule, hit: new Set(sim.affectedIds), lost: sim.qualifiedLeads };
  });

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    setCanAnimate(true);
    setArmed(true);
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setArmed(false);
          io.disconnect();
        }
      },
      { threshold: 0.3 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const replay = () => {
    setArmed(false);
    setRun((n) => n + 1);
  };

  return (
    <section ref={rootRef} className={`${s.root} ${armed ? s.armed : ''}`} aria-labelledby="receipt-h">
      <div className={s.inner}>
        <h2 id="receipt-h" className={s.title}>
          Would you block <span className={s.titleFree}>“free”</span>?
        </h2>

        <div className={s.machine}>
          <div className={s.dog} aria-hidden="true">
            <SpotMascot size={80} />
          </div>
          <div className={s.printer} aria-hidden="true">
            <span className={s.led} />
            <span className={s.printerLabel}>Spot-1</span>
            <span className={s.vents} />
            <span className={s.slot} />
          </div>
          <div className={s.paperClip}>
            <div key={run} className={s.paper}>
              <p className={s.rHead}>Audit receipt · Northwind</p>
              <div className={s.rules}>
                {results.map(({ rule, hit, lost }, r) => (
                  <section key={rule.id} className={s.rule} style={{ ['--r' as string]: r }} aria-label={rule.title}>
                    <h3 className={s.ruleTitle}>{rule.title}</h3>
                    <p className={s.ruleDetail}>{rule.detail}</p>
                    <ul className={s.lines}>
                      {shown.map((q, i) => {
                        const blocked = hit.has(q.id);
                        return (
                          <li key={q.id} className={s.line}>
                            <div className={s.lineMain}>
                              <p className={s.term}>
                                “<Highlight text={q.text} />”
                              </p>
                              <p className={s.nums}>
                                {usd(q.costCents)} spent · {plural(q.qualifiedLeads, 'past lead')}
                              </p>
                            </div>
                            <span
                              className={`${s.stamp} ${blocked ? s.stampBlock : s.stampKeep}`}
                              style={{ ['--n' as string]: i }}
                            >
                              {blocked ? 'Block' : 'Keep'}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                    <div className={s.total}>
                      <span className={s.totalLabel}>Past leads affected</span>
                      <span className={`${s.totalNum} ${lost > 0 ? s.totalBad : ''}`}>{lost}</span>
                    </div>
                  </section>
                ))}
              </div>
              <p className={s.fineprint}>Leads these searches brought in over the last 30 days. Not a forecast.</p>
            </div>
          </div>
        </div>

        {canAnimate ? (
          <button type="button" className={s.replay} onClick={replay}>
            Replay
          </button>
        ) : null}
      </div>
    </section>
  );
}
