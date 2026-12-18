import { describe, expect, it } from 'vitest';
import {
  buildEditedPayload,
  diffRequestedConfirmed,
  errorMessage,
  formatPct,
  formatUsd,
  mergeEvents,
  num,
  stateTone,
  summarizeEvent,
  validatorRejections,
} from '../components/format';
import { aggregateRuns, failingRuns, mean, normalizeRun } from '../components/aggregate';

describe('format', () => {
  it('parses numerics and strings from pg', () => {
    expect(num('0.1234')).toBe(0.1234);
    expect(num(null)).toBeNull();
    expect(num('abc')).toBeNull();
    expect(formatUsd('0.5')).toBe('$0.5000');
    expect(formatUsd(null)).toBe('n/a');
    expect(formatPct(0.756)).toBe('76%');
  });
  it('errorMessage surfaces demo_cap message', () => {
    expect(errorMessage({ error: { code: 'demo_cap', message: 'Daily cap reached' } }, 429)).toBe(
      'Daily cap reached (demo_cap, HTTP 429)',
    );
    expect(errorMessage(null, 500)).toBe('Request failed (HTTP 500)');
  });
  it('builds edited payload', () => {
    const t = { accountId: 'a', adGroupId: 'g', keyword: 'free', matchType: 'broad' as const };
    expect(buildEditedPayload(t, { keyword: ' cheap ', matchType: 'exact' })).toEqual({
      accountId: 'a',
      adGroupId: 'g',
      keyword: 'cheap',
      matchType: 'exact',
    });
    expect(buildEditedPayload(t, { keyword: '', matchType: '' })).toEqual(t);
  });
  it('diffs requested vs confirmed', () => {
    const rows = diffRequestedConfirmed({ a: 1, b: 2 }, { a: 1, b: 3, c: 4 });
    expect(rows.find((r) => r.key === 'a')?.differs).toBe(false);
    expect(rows.find((r) => r.key === 'b')?.differs).toBe(true);
    expect(rows.find((r) => r.key === 'c')?.differs).toBe(true);
    expect(diffRequestedConfirmed({ a: 1 }, null)[0].differs).toBe(true);
  });
  it('partially_applied is not ok tone', () => {
    expect(stateTone('partially_applied')).toBe('warn');
    expect(stateTone('confirmed')).toBe('ok');
  });
  it('merges events by seq', () => {
    const merged = mergeEvents([{ seq: 2 }, { seq: 1 }], [{ seq: 2 }, { seq: 3 }]);
    expect(merged.map((e) => e.seq)).toEqual([1, 2, 3]);
  });
  it('summarizes events', () => {
    expect(summarizeEvent('apply.attempt', { attempt: 2, status: '429' })).toBe('apply attempt 2: 429');
    expect(summarizeEvent('unknown.type', {})).toBe('');
  });
});

describe('aggregate', () => {
  const run = (over: Record<string, unknown>) =>
    normalizeRun({
      id: String(Math.random()),
      agentVersion: 'v1',
      model: 'm',
      caseId: 'c1',
      suite: 'dev',
      runIndex: 0,
      cost: '0.10',
      latencyMs: 1000,
      scores: { precision: 1, recall: 0.5, trapPassRate: 1, evidenceAccuracy: 1, consistency: null, failures: [] },
      ...over,
    });
  it('means ignoring nulls', () => {
    expect(mean([1, null, 3])).toBe(2);
    expect(mean([null])).toBeNull();
  });
  it('groups by suite/version/model', () => {
    const runs = [
      run({ caseId: 'c1' }),
      run({ caseId: 'c2', scores: { precision: 0, recall: 0.5, trapPassRate: 0, evidenceAccuracy: null, failures: ['missed x'] }, cost: '0.30' }),
      run({ agentVersion: 'v0' }),
    ];
    const agg = aggregateRuns(runs);
    expect(agg).toHaveLength(2);
    const v1 = agg.find((a) => a.agentVersion === 'v1')!;
    expect(v1.runs).toBe(2);
    expect(v1.cases).toBe(2);
    expect(v1.precision).toBe(0.5);
    expect(v1.evidenceAccuracy).toBe(1);
    expect(v1.consistency).toBeNull();
    expect(v1.cost).toBeCloseTo(0.2);
    expect(v1.failingRuns).toBe(1);
    expect(failingRuns(runs)).toHaveLength(1);
  });
  it('tolerates missing scores', () => {
    const r = normalizeRun({});
    expect(r.precision).toBeNull();
    expect(r.failures).toEqual([]);
    expect(aggregateRuns([r])).toHaveLength(1);
  });
});

describe('validatorRejections', () => {
  it('extracts brand-term rejections from the event log', () => {
    const out = validatorRejections([
      { type: 'tool.call', payload: {} },
      {
        type: 'validator.rejected',
        payload: { type: 'add_negative_keyword', target: { keyword: 'northwind coffee' }, notes: ['brand terms are never negated'] },
      },
    ]);
    expect(out).toEqual([
      { type: 'add_negative_keyword', keyword: 'northwind coffee', notes: ['brand terms are never negated'] },
    ]);
  });
  it('returns nothing when there are no rejections', () => {
    expect(validatorRejections([{ type: 'turn.completed', payload: {} }])).toEqual([]);
  });
});
