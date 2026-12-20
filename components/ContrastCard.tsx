'use client';

import { Fragment, useEffect, useState, type ReactNode } from 'react';
import type { ResolvedContrast } from './guided-model';
import { usd, type RowView } from './intent-view';
import { motionAllowed } from './useReveal';
import { VERDICT } from './verdicts';
import g from '../ui/styles/guided.module.css';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

function Marked({ text, term }: { text: string; term: string }) {
  if (!term) return <>{text}</>;
  const re = new RegExp(`(${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\w*)`, 'gi');
  const out: ReactNode[] = text.split(re).map((part, i) =>
    i % 2 === 1 ? <mark key={i} className={g.mark}>{part}</mark> : <Fragment key={i}>{part}</Fragment>,
  );
  return <>{out}</>;
}

function Side({ row, mark, shown, delay }: { row: RowView; mark: string; shown: boolean; delay: number }) {
  const d = row.decision ?? 'wait';
  return (
    <article
      className={cx(g.side, g[`side_${d}`], !shown && g.sideHide)}
      style={{ transitionDelay: `${delay}ms` }}
      aria-label={`“${row.text}”, ${row.decision ? VERDICT[row.decision] : 'no verdict'}`}
    >
      <p className={g.sideQuery}>“<Marked text={row.text} term={mark} />”</p>
      <dl className={g.sideStats}>
        <div><dt>Spent so far</dt><dd>{usd(row.costCents)}</dd></div>
        <div><dt>Qualified leads</dt><dd>{row.qualifiedLeads}</dd></div>
      </dl>
      {row.decision ? (
        <span className={cx(g.sideStamp, !shown && g.sideStampHide)} style={{ transitionDelay: `${delay + 250}ms` }}>
          <span className={cx(g.stamp, g.stampBig, g[`stamp_${row.decision}`])}>{VERDICT[row.decision]}</span>
        </span>
      ) : null}
    </article>
  );
}

/** The aha: two searches a word rule cannot tell apart, or one search with the wrong page. */
export function ContrastCard({ contrast, ready }: { contrast: ResolvedContrast; ready: boolean }) {
  const [shown, setShown] = useState(!motionAllowed() || ready);
  useEffect(() => {
    if (!ready || shown) return;
    const t = setTimeout(() => setShown(true), 60);
    return () => clearTimeout(t);
  }, [ready, shown]);

  return (
    <section className={g.aha} aria-labelledby="aha-h" id="aha">
      <p className={g.eyebrow}>The difference that matters</p>
      <h2 className={g.h2} id="aha-h">
        {contrast.kind === 'pair' ? 'Same word, different searcher' : 'Right searcher, wrong page'}
      </h2>
      {contrast.kind === 'pair' ? (
        <div className={g.pair}>
          <Side row={contrast.a} mark={contrast.mark} shown={shown} delay={0} />
          <Side row={contrast.b} mark={contrast.mark} shown={shown} delay={160} />
        </div>
      ) : (
        <div className={cx(g.pair, g.pageSolo)}>
          <Side row={contrast.row} mark="" shown={shown} delay={0} />
          {contrast.row.ad && contrast.row.page ? (
            <article className={cx(g.side, g.side_other, !shown && g.sideHide)} style={{ transitionDelay: '160ms' }} aria-label="Where the ad sends this search">
              <ul className={g.chain}>
                <li><span>Search</span><span>“{contrast.row.text}”</span></li>
                <li><span>Ad shown</span><span>{contrast.row.ad.headline}{contrast.row.ad.description ? ` — ${contrast.row.ad.description}` : ''}</span></li>
                <li className={g.chainBad}><span>Lands on</span><span><b>{contrast.row.page.title}</b></span></li>
                {contrast.fit ? <li className={g.chainFit}><span>Fits better</span><span><b>{contrast.fit.title}</b></span></li> : null}
              </ul>
            </article>
          ) : null}
        </div>
      )}
      <p className={cx(g.angle, !shown && g.angleHide)}>{contrast.angle}</p>
    </section>
  );
}
