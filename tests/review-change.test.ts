import { describe, expect, it } from 'vitest';
import type { Finding } from '../lib/intent/contracts';
import { compareReviews, latestOwnerFact, nextActionFor, type Clarification, type ReviewRow } from '../components/review-change';

const f = (queryId: string, decision: Finding['decision']): Finding =>
  ({ queryId, decision, reason: 'r', factIds: [], ...(decision === 'investigate' ? { question: 'q?' } : {}) }) as Finding;

const clar = (previousFindings: Finding[], queryId = 'q1'): Clarification => ({
  previousTurnId: 't0',
  queryId,
  question: 'Do you do repairs?',
  answer: 'Yes',
  previousFindings,
});

const row = (queryId: string, decision: ReviewRow['decision'], extra: Partial<ReviewRow> = {}): ReviewRow => ({
  queryId,
  text: `text ${queryId}`,
  decision,
  reason: 'because',
  question: null,
  blockedReason: null,
  ...extra,
});

describe('compareReviews', () => {
  it('reports the answered search change with plain labels and reason', () => {
    const c = compareReviews(clar([f('q1', 'investigate'), f('q2', 'keep')]), [
      row('q1', 'exclude', { blockedReason: 'unsafe' }),
      row('q2', 'keep'),
    ]);
    expect(c.target).toMatchObject({ fromLabel: 'Ask the owner', toLabel: 'Block', changed: true, reason: 'because', blockedReason: 'unsafe' });
    expect(c.others).toEqual([]);
    expect(c.unchanged).toBe(1);
    expect(c.changeCount).toBe(1);
  });

  it('handles zero changes', () => {
    const c = compareReviews(clar([f('q1', 'investigate'), f('q2', 'keep')]), [
      row('q1', 'investigate', { question: 'Still?' }),
      row('q2', 'keep'),
    ]);
    expect(c.target?.changed).toBe(false);
    expect(c.target?.question).toBe('Still?');
    expect(c.changeCount).toBe(0);
    expect(c.unchanged).toBe(1);
  });

  it('lists other changes compactly without attributing them', () => {
    const c = compareReviews(clar([f('q1', 'investigate'), f('q2', 'keep'), f('q3', 'wait')]), [
      row('q1', 'keep'),
      row('q2', 'exclude'),
      row('q3', 'wait'),
    ]);
    expect(c.others.map((o) => [o.queryId, o.fromLabel, o.toLabel])).toEqual([['q2', 'Keep', 'Block']]);
    expect(c.unchanged).toBe(1);
    expect(c.changeCount).toBe(2);
  });

  it('treats new and removed searches honestly', () => {
    const c = compareReviews(clar([f('q1', 'investigate'), f('gone', 'keep')]), [row('q1', 'keep'), row('fresh', 'wait')]);
    expect(c.others[0]).toMatchObject({ queryId: 'fresh', isNew: true, fromLabel: 'New search', toLabel: 'Wait' });
    expect(c.removed).toBe(1);
  });

  it('survives a missing target and missing previous findings', () => {
    const c = compareReviews(clar(undefined as unknown as Finding[], 'nope'), [row('q2', 'keep')]);
    expect(c.target).toBeNull();
    expect(c.others).toHaveLength(1);
  });

  it('derives the next action from the proposal state', () => {
    expect(nextActionFor('exclude', false, 'awaiting_approval')).toMatch(/Nothing is applied until you approve/);
    expect(nextActionFor('exclude', false, 'approved')).toMatch(/already approved/);
    expect(nextActionFor('exclude', false, 'rejected')).toMatch(/rejected/);
    expect(nextActionFor('exclude', false, null)).not.toMatch(/approve it/);
  });

  it('gives a next action for every decision', () => {
    expect(nextActionFor('investigate', false)).toMatch(/answer/i);
    expect(nextActionFor('keep', true)).toMatch(/Nothing to do/);
    expect(nextActionFor(null, false)).toMatch(/no recommendation/);
  });
});

describe('already blocked', () => {
  it('labels items held back by an existing negative as Already blocked', () => {
    const c = compareReviews(clar([f('q1', 'investigate'), f('q2', 'exclude')]), [
      row('q1', 'keep'),
      row('q2', 'investigate', { blockedReason: 'This search is already blocked by an existing negative keyword.' }),
    ]);
    expect(c.others[0]).toMatchObject({ alreadyBlocked: true, fromLabel: 'Block', toLabel: 'Already blocked' });
  });
});

describe('latestOwnerFact', () => {
  const text = (q: string, a: string) => `The business owner answered the question "${q}" with: ${a}`;
  it('returns the newest saved owner answer', () => {
    const o = latestOwnerFact([
      { id: 'f1', text: 'We fix pipes' },
      { id: 'f_clarification_2', text: text('A?', 'one') },
      { id: 'f_clarification_3', text: text('B?', 'two') },
    ]);
    expect(o).toMatchObject({ id: 'f_clarification_3', question: 'B?', answer: 'two' });
  });
  it('returns null without one and falls back to raw text when unparsable', () => {
    expect(latestOwnerFact([{ id: 'f1', text: 'x' }])).toBeNull();
    expect(latestOwnerFact([{ id: 'f_clarification_2', text: 'odd' }])).toMatchObject({ question: null, answer: 'odd' });
  });
});
