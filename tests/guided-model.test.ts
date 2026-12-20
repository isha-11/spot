import { describe, expect, it } from 'vitest';
import { STORIES } from '../app/stories/stories';
import { demoStory } from '../lib/intent/stories';
import { buildRows, type IntentAudit } from '../components/intent-view';
import { blockImpact, buildSteps, approveOutcome, firstOpenStep, foundLine, laneCounts, resolveContrast } from '../components/guided-model';
import { pagesRequest, pagesAccountId, resetPagesStory } from '../components/pages-sandbox';
import type { TurnPayload } from '../components/TurnView';

function rowsFor(story: 'northwind' | 'northpeak' | 'coolbreeze') {
  const d = demoStory(story);
  const audit: IntentAudit = { input: d.input, findings: d.findings, blocked: null, existing: [] };
  return { audit, rows: buildRows(audit, [], [], []) };
}

describe('story contrast', () => {
  for (const story of STORIES) {
    it(`${story.id}: names ids that exist in the story data and resolve with a verdict`, () => {
      const { rows } = rowsFor(story.id);
      const ids = story.contrast.kind === 'pair' ? story.contrast.ids : [story.contrast.id];
      for (const id of ids) expect(rows.map((r) => r.queryId)).toContain(id);
      const resolved = resolveContrast(story.contrast, rows);
      expect(resolved).not.toBeNull();
      expect(story.contrast.angle.length).toBeGreaterThan(20);
    });
  }

  it('northwind pairs a block with zero leads against a keep with leads', () => {
    const { rows } = rowsFor('northwind');
    const c = resolveContrast(STORIES.find((s) => s.id === 'northwind')!.contrast, rows);
    expect(c?.kind).toBe('pair');
    if (c?.kind !== 'pair') return;
    expect([c.a.decision, c.a.qualifiedLeads]).toEqual(['exclude', 0]);
    expect([c.b.decision, c.b.qualifiedLeads]).toEqual(['keep', 5]);
  });

  it('coolbreeze shows the ad, the page it lands on and the page that fits', () => {
    const { rows } = rowsFor('coolbreeze');
    const c = resolveContrast(STORIES.find((s) => s.id === 'coolbreeze')!.contrast, rows);
    expect(c?.kind).toBe('page');
    if (c?.kind !== 'page') return;
    expect(c.row.decision).toBe('mismatch');
    expect(c.row.ad?.headline).toBeTruthy();
    expect(c.row.page?.title).toBe('AC Replacement and Financing');
    expect(c.fit?.title).toBe('24/7 Emergency AC Repair');
  });

  it('returns null instead of inventing data when an id is missing', () => {
    const { rows } = rowsFor('northpeak');
    expect(resolveContrast({ kind: 'pair', ids: ['nope', 'q_10_inch_tablet_sleeve'], mark: 'x', angle: 'y' }, rows)).toBeNull();
    expect(resolveContrast({ kind: 'page', id: 'nope', angle: 'y' }, rows)).toBeNull();
  });
});

describe('guided model', () => {
  it('builds the closing line from the verdict counts', () => {
    const { rows } = rowsFor('northwind');
    expect(foundLine(laneCounts(rows))).toBe('Spot found 4 searches to block, 1 question for you, 1 page to fix, 1 to wait on and 2 to keep.');
    expect(foundLine(laneCounts(rowsFor('northpeak').rows))).toBe('Spot found 1 search to block and 1 to keep.');
  });

  it('orders steps as blocks then the question and resumes at the first open one', () => {
    const { rows } = rowsFor('northwind');
    const steps = buildSteps(rows.map((r) => r)); // no proposals yet, so no block steps
    expect(steps.map((s) => s.kind)).toEqual(['ask']);
    expect(firstOpenStep(steps)).toBe(0);
  });

  it('explains the exact block with the neighbour that keeps running', () => {
    const { audit, rows } = rowsFor('northwind');
    const row = rows.find((r) => r.queryId === 'q_free_espresso_machine_home')!;
    const impact = blockImpact(audit, row, rows);
    expect(impact.matched).toBe(1);
    expect(impact.leadsAtRisk).toBe(0);
    expect(impact.untouched).toBe(8);
    expect(impact.neighbour?.row.text).toBe('commercial espresso machine free installation');
    expect(impact.neighbour?.shared).toEqual(['free']);
    expect(approveOutcome(impact)).toBe('Your ad stops showing for this exact search. “commercial espresso machine free installation” still runs.');
  });
});

describe('guided steps from the sandbox', () => {
  it('turns northwind into four block steps and one question, and resumes after saved decisions', () => {
    const store = new Map<string, string>();
    (globalThis as unknown as { localStorage: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    resetPagesStory(pagesAccountId('northwind'));
    const load = () => {
      const res = pagesRequest<TurnPayload>('GET', '/api/turns/northwind');
      if (!res.ok) throw new Error(res.error);
      const p = res.data;
      return buildSteps(buildRows(p.audit!, p.proposals, p.decisions, p.ledger));
    };
    let steps = load();
    expect(steps.map((s) => s.kind)).toEqual(['block', 'block', 'block', 'block', 'ask']);
    expect(firstOpenStep(steps)).toBe(0);
    for (const st of steps.slice(0, 2)) {
      if (st.kind === 'block') pagesRequest('POST', `/api/proposals/${st.row.proposal!.id}/decision`, { action: st.row.queryId.includes('home') ? 'approve' : 'reject' });
    }
    steps = load();
    expect(firstOpenStep(steps)).toBe(2);
    for (const st of steps.slice(2, 4)) {
      if (st.kind === 'block') pagesRequest('POST', `/api/proposals/${st.row.proposal!.id}/decision`, { action: 'approve' });
    }
    expect(firstOpenStep(load())).toBe(4);
    resetPagesStory(pagesAccountId('northwind'));
  });
});
