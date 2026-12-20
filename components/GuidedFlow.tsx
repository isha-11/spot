'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Story } from '../app/stories/stories';
import { ContrastCard } from './ContrastCard';
import { EndCard } from './EndCard';
import { buildSteps, firstOpenStep, resolveContrast } from './guided-model';
import { GuidedSteps } from './GuidedSteps';
import type { IntentAudit, RowView } from './intent-view';
import { OpeningScene } from './OpeningScene';
import type { OwnerFact } from './review-change';
import { motionAllowed } from './useReveal';
import g from '../ui/styles/guided.module.css';

type Props = {
  story: Story | undefined;
  name: string;
  audit: IntentAudit;
  rows: RowView[];
  turnId: string;
  accountId: string;
  readOnly: boolean;
  /** Set when this review follows an owner answer. */
  answer: { question: string | null; answer: string } | null;
  ownerFact: OwnerFact | null;
  onChanged: () => void;
  onNavigate: (turnId: string) => void;
  onReset: () => void;
  resetting: boolean;
  switcher: ReactNode;
  allRows: ReactNode;
  onEnd: (atEnd: boolean) => void;
};

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

/** Scene, then the aha, then one step at a time, then the receipt. Remounted for each review. */
export function GuidedFlow(p: Props) {
  const steps = useMemo(() => buildSteps(p.rows), [p.rows]);
  // Fresh means nothing has been decided or answered yet, so the story plays from the top.
  const [fresh] = useState(() => !p.answer && p.rows.every((r) => !r.decisionRecord));
  const [intro] = useState(() => !p.answer);
  const [sceneDone, setSceneDone] = useState(!fresh);
  const [active, setActive] = useState(() => firstOpenStep(steps));
  const [focusToken, setFocusToken] = useState(0);
  const ahaRef = useRef<HTMLDivElement>(null);

  const contrast = useMemo(() => resolveContrast(p.story?.contrast, p.rows), [p.story, p.rows]);
  const atEnd = active >= steps.length;
  const { onEnd } = p;
  useEffect(() => onEnd(atEnd), [atEnd, onEnd]);

  // After the scene, bring the aha into view if it sits below the fold.
  useEffect(() => {
    if (!fresh || !sceneDone || !motionAllowed()) return;
    const el = ahaRef.current;
    if (!el) return;
    const t = setTimeout(() => {
      const r = el.getBoundingClientRect();
      if (r.top > window.innerHeight * 0.55) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 350);
    return () => clearTimeout(t);
  }, [fresh, sceneDone]);

  function go(i: number, focus: boolean) {
    setActive(i);
    if (focus) setFocusToken((n) => n + 1);
  }

  return (
    <div className={g.root}>
      {intro ? (
        <div className={g.wide}>
          <OpeningScene
            story={p.story}
            name={p.name}
            rows={p.rows}
            autoplay={fresh}
            compact={!fresh}
            onDone={() => setSceneDone(true)}
          />
        </div>
      ) : null}

      <div className={cx(g.gate, !sceneDone && g.gateClosed)}>
        {intro && contrast ? (
          <div className={g.wide} ref={ahaRef}>
            <ContrastCard contrast={contrast} ready={sceneDone} />
          </div>
        ) : null}

        {atEnd ? (
          <EndCard
            name={p.name}
            steps={steps}
            rows={p.rows}
            answer={p.answer}
            ownerFact={p.ownerFact}
            onGoTo={(i) => go(i, true)}
            onReset={p.onReset}
            resetting={p.resetting}
            switcher={p.switcher}
            allRows={p.allRows}
            focusToken={focusToken}
          />
        ) : (
          <GuidedSteps
            steps={steps}
            active={active}
            onActive={go}
            onSummary={() => go(steps.length, true)}
            audit={p.audit}
            rows={p.rows}
            turnId={p.turnId}
            accountId={p.accountId}
            readOnly={p.readOnly}
            onChanged={p.onChanged}
            onNavigate={p.onNavigate}
            focusToken={focusToken}
          />
        )}
      </div>
    </div>
  );
}
