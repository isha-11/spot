'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { StoryIcon } from '../ui/icons/StoryIcon';
import type { Story } from '../app/stories/stories';
import { foundLine, laneCounts } from './guided-model';
import { leadsLabel, usd, type RowView } from './intent-view';
import { motionAllowed } from './useReveal';
import { VERDICT } from './verdicts';
import g from '../ui/styles/guided.module.css';

type Props = {
  story: Story | undefined;
  name: string;
  rows: RowView[];
  /** Play the scene on mount. When false the end state shows, and Replay plays it. */
  autoplay: boolean;
  /** Show only the card and the closing line until Replay is pressed. */
  compact: boolean;
  onDone: () => void;
};

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/**
 * Opening scene, about 5 seconds: the business card appears, each search drops in, Spot stamps
 * its verdict and the lane tally counts up, then one line sums it up. Reduced motion, and any
 * visit that is not fresh, shows the end state at once.
 */
export function OpeningScene({ story, name, rows, autoplay, compact, onDone }: Props) {
  const total = rows.length;
  const [cardIn, setCardIn] = useState(true);
  const [dropped, setDropped] = useState(total);
  const [stamped, setStamped] = useState(total);
  const [done, setDone] = useState(true);
  const [run, setRun] = useState(0);
  const [replayed, setReplayed] = useState(false);
  const [bump, setBump] = useState<string | null>(null);
  const doneCb = useRef(onDone);
  doneCb.current = onDone;

  const lanes = useMemo(() => laneCounts(rows), [rows]);
  const line = useMemo(() => foundLine(lanes), [lanes]);
  const queries = useMemo(() => rows.map((r) => ({ id: r.queryId, decision: r.decision })), [rows]);
  const spent = rows.reduce((a, r) => a + r.costCents, 0);
  const leads = rows.reduce((a, r) => a + r.qualifiedLeads, 0);

  useLayoutEffect(() => {
    const play = (autoplay || run > 0) && motionAllowed();
    if (!play) {
      setCardIn(true);
      setDropped(total);
      setStamped(total);
      setDone(true);
      if (run === 0) doneCb.current();
      return;
    }
    setCardIn(false);
    setDropped(0);
    setStamped(0);
    setDone(false);
    setBump(null);
    const step = Math.min(380, 3300 / Math.max(total, 1));
    const t0 = 650;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const at = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms));
    at(40, () => setCardIn(true));
    for (let i = 0; i < total; i += 1) {
      at(t0 + i * step, () => setDropped(i + 1));
      at(t0 + i * step + 240, () => {
        setStamped(i + 1);
        setBump(queries[i].decision);
      });
    }
    const end = t0 + total * step + 420;
    at(end, () => {
      setDone(true);
      setBump(null);
      if (run === 0) doneCb.current();
    });
    return () => timers.forEach(clearTimeout);
    // The scene is keyed to the replay counter only. Row data is stable for the life of a turn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);

  const stampedLanes = (d: string) => queries.slice(0, stamped).filter((q) => q.decision === d).length;
  const showRows = !compact || replayed;

  return (
    <section className={g.scene} aria-labelledby="scene-h">
      <p className="sr-only" id="scene-h">Spot sorts every search into a verdict</p>
      <div className={cx(g.card, !cardIn && g.cardHide)}>
        {story ? <span className={g.badge}><StoryIcon id={story.id} size={34} /></span> : null}
        <div className={g.cardText}>
          <p className={g.cardName}>{name}</p>
          {story ? <p className={g.cardTrade}>{story.trade}</p> : null}
        </div>
        <span className={g.chip}>Fictional account</span>
      </div>
      <dl className={cx(g.totals, !cardIn && g.cardHide)}>
        <div><dt>Searches</dt><dd>{total}</dd></div>
        <div><dt>Spent so far</dt><dd>{usd(spent)}</dd></div>
        <div><dt>Qualified leads</dt><dd>{leads}</dd></div>
      </dl>

      {showRows ? (
        <>
          <ul className={g.tally} aria-label="Searches by verdict">
            {lanes.filter((l) => l.count > 0).map((l) => (
              <li key={l.decision} className={cx(g.lane, bump === l.decision && g.laneBump)}>
                <span className={cx(g.laneDot, g[`laneDot_${l.decision}`])} aria-hidden="true" />
                {VERDICT[l.decision]} <b>{done ? l.count : stampedLanes(l.decision)}</b>
              </li>
            ))}
          </ul>
          <ul className={g.queue} aria-label="Searches Spot reviewed">
            {rows.map((r, i) => (
              <li key={r.queryId} className={cx(g.qrow, i >= dropped && g.qrowHide)}>
                <span className={g.qtext}>{r.text}</span>
                <span className={g.qnums}>{usd(r.costCents)} · {leadsLabel(r.qualifiedLeads)}</span>
                {r.decision ? (
                  <span className={cx(g.qstamp, i >= stamped && g.qstampHide)}>
                    <span className={cx(g.stamp, g[`stamp_${r.decision}`])}>{VERDICT[r.decision]}</span>
                  </span>
                ) : <span />}
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <div className={g.sceneFoot}>
        <p className={cx(g.final, !done && g.finalHide)} role="status">{done ? line : ''}</p>
        <button
          type="button"
          className={g.replay}
          onClick={() => {
            setReplayed(true);
            setRun((n) => n + 1);
          }}
          disabled={!done}
        >
          Replay
        </button>
      </div>
    </section>
  );
}
