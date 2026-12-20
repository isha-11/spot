'use client';

import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { useBelow, useReveal, type RevealState } from './useReveal';
import { showcaseFindings, showcaseInput } from '../lib/intent/showcase';
import type { Decision } from '../lib/intent/contracts';
import { VERDICT } from './verdicts';
import s from '../ui/styles/home.module.css';

const QUERY_ID = 'q_espresso_machine_financing';
const AD_ID = 'ad_financing';
const TERM = /(financ\w*|monthly payments)/i;

const usd = (cents: number) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

function Marked({ text, term, cls }: { text: string; term: RegExp | null; cls: string }) {
  if (!term) return <>{text}</>;
  const g = new RegExp(term.source, 'gi');
  const out: ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = g.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(
      <mark key={m.index} className={`${s.mark} ${cls}`}>
        {m[0]}
      </mark>,
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return (
    <>
      {out.map((n, i) => (
        <Fragment key={i}>{n}</Fragment>
      ))}
    </>
  );
}

function Arrow({ className, state }: { className: string; state: RevealState }) {
  return (
    <span className={`${s.arrow} ${className}`} data-reveal={state} aria-hidden="true">
      <svg viewBox="0 0 64 64">
        <path pathLength={1} d="M6 42 C 20 8, 40 8, 55 30" />
        <path pathLength={1} className={s.head} d="M45 27 L56 31 L51 42" />
      </svg>
    </span>
  );
}

function Machine() {
  return (
    <svg className={s.machine} viewBox="0 0 120 104" role="img" aria-label="Espresso machine illustration">
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <rect className={s.mFill} x="16" y="14" width="78" height="58" rx="9" />
        <rect className={`${s.ln}`} pathLength={1} x="16" y="14" width="78" height="58" rx="9" />
        <rect className={s.ln} pathLength={1} x="22" y="6" width="66" height="8" rx="3" />
        <circle className={s.ln} pathLength={1} cx="37" cy="31" r="9" />
        <path className={s.ln} pathLength={1} d="M37 31 L42 25" />
        <circle className={s.dot} cx="64" cy="29" r="3.2" />
        <circle className={s.dot} cx="77" cy="29" r="3.2" />
        <rect className={s.ln} pathLength={1} x="42" y="46" width="26" height="8" rx="2" />
        <path className={s.ln} pathLength={1} d="M40 58 H70 M70 58 L100 66" />
        <path className={s.ln} pathLength={1} d="M16 42 H8 V66" />
        <path className={s.ln} pathLength={1} d="M46 64 H66 V74 A8 8 0 0 1 58 82 H54 A8 8 0 0 1 46 74 Z" />
        <path className={s.steam} d="M52 60 q-3 -3 0 -6 M60 60 q-3 -3 0 -6" />
        <rect className={s.ln} pathLength={1} x="10" y="86" width="90" height="8" rx="2" />
        <path className={s.ln} pathLength={1} d="M22 94 V99 M88 94 V99" />
      </g>
    </svg>
  );
}

export function RightCustomerWrongPage() {
  const input = useMemo(() => showcaseInput(), []);
  const findings = useMemo(() => showcaseFindings(), []);
  const [run, setRun] = useState(0);

  // Wide: one trigger runs the whole timeline. Stacked: each panel runs on its own as it scrolls into view.
  const stacked = useBelow(62);
  const group = useReveal<HTMLDivElement>({ enabled: !stacked });
  const search = useReveal<HTMLElement>({ enabled: stacked });
  const adR = useReveal<HTMLElement>({ enabled: stacked });
  const pageR = useReveal<HTMLElement>({ enabled: stacked });
  const verdictR = useReveal<HTMLDivElement>({ enabled: stacked });
  const st = (own: RevealState) => (stacked ? own : group.state);

  const replay = () => {
    if (stacked) {
      document.getElementById('journey-stage')?.scrollIntoView({ block: 'start', behavior: 'instant' });
      [search, adR, pageR, verdictR].forEach((u) => u.rearm());
    } else {
      group.rearm();
    }
    setRun((n) => n + 1);
  };

  const q = input.queries.find((x) => x.id === QUERY_ID)!;
  const ad = input.ads.find((x) => x.id === AD_ID)!;
  const page = input.pages.find((x) => x.id === ad.pageId)!;
  const finding = findings.find((x) => x.queryId === QUERY_ID)!;
  const decision: Decision = finding.decision;
  const missing = !/financ/i.test(page.body);
  const note = missing ? 'Never mentions financing.' : 'Mentions financing.';
  const leads = `${q.qualifiedLeads} qualified ${q.qualifiedLeads === 1 ? 'lead' : 'leads'}`;

  return (
    <div ref={group.ref} className={s.theatre}>
      <div key={run} id="journey-stage" className={s.stage}>
        <article ref={search.ref} data-reveal={st(search.state)} className={`${s.panel} ${s.pSearch}`} aria-label="The search">
          <p className={s.tag}>1 · Someone searches</p>
          <div className={s.pill}>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <circle cx="8.5" cy="8.5" r="5.5" />
              <path d="M13 13 L18 18" />
            </svg>
            <span>
              <Marked text={q.text} term={TERM} cls={s.mQ!} />
            </span>
          </div>
          <p className={s.meta}>
            <span className={s.nb}>{q.clicks} clicks</span> · <span className={s.nb}>{usd(q.costCents)}</span> ·{' '}
            <span className={s.nb}>{leads}</span>
          </p>
        </article>

        <Arrow className={s.a1!} state={st(adR.state)} />

        <article ref={adR.ref} data-reveal={st(adR.state)} className={`${s.panel} ${s.pAd}`} aria-label="The ad">
          <p className={s.tag}>2 · The ad they click</p>
          <div className={s.ad}>
            <p className={s.sponsor}>Sponsored</p>
            <p className={s.adHead}>
              <Marked text={ad.headline} term={TERM} cls={s.mAd!} />
            </p>
            <p className={s.adBody}>
              <Marked text={ad.description} term={TERM} cls={s.mAd!} />
            </p>
            <svg className={s.cursor} viewBox="0 0 24 28" aria-hidden="true">
              <path d="M4 2 L4 22 L9 17.5 L12.5 25 L16 23.5 L12.6 16.2 L19 15.8 Z" />
            </svg>
            <span className={s.ring} aria-hidden="true" />
          </div>
        </article>

        <Arrow className={s.a2!} state={st(pageR.state)} />

        <article ref={pageR.ref} data-reveal={st(pageR.state)} className={`${s.panel} ${s.pPage}`} aria-label="The page">
          <p className={s.tag}>3 · The page it opens</p>
          <div className={s.browser}>
            <div className={s.chrome} aria-hidden="true">
              <i />
              <i />
              <i />
              <span>{page.title}</span>
            </div>
            <div className={s.site}>
              <div className={s.siteHero}>
                <Machine />
                <div className={s.siteText}>
                  <p className={s.siteH}>{page.title.replace(/^Northwind Coffee: /, '')}</p>
                  <p className={s.siteP}>{page.body}</p>
                  <span className={s.siteBtn} aria-hidden="true">
                    Request a quote
                  </span>
                </div>
              </div>
              {missing ? (
                <div className={s.slot}>
                  <span>Financing (missing)</span>
                </div>
              ) : null}
            </div>
            <div className={s.note}>
              <svg viewBox="0 0 48 40" aria-hidden="true">
                <path pathLength={1} d="M44 36 C 30 38, 12 30, 8 8" />
                <path pathLength={1} className={s.head} d="M3 16 L8 7 L15 14" />
              </svg>
              <p>{note}</p>
            </div>
          </div>
        </article>
      </div>

      <div ref={verdictR.ref} data-reveal={st(verdictR.state)} className={s.verdict}>
        <div key={run} className={s.vIn}>
          <span className={s.stamp}>{VERDICT[decision]}</span>
          <p>{finding.reason}</p>
        </div>
        <button type="button" className={s.ctl} onClick={replay}>
          <span aria-hidden="true">↻</span> Replay
        </button>
      </div>

      <p className="sr-only">
        Someone searched “{q.text}”. The ad “{ad.headline}” opened “{page.title}”. Spot says {VERDICT[decision]}.{' '}
        {finding.reason}
      </p>
    </div>
  );
}
