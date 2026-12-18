import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { aggregate, type RunRecord } from '../eval/aggregate';
import { parseArgs } from '../eval/cli';
import { loadHeldoutCases } from '../eval/cases';
import {
  computeAgreement,
  judgeProposals,
  loadJudgeLabels,
  measureJudgeAgreement,
  parseJudgeScore,
  resolveJudgeConfig,
} from '../eval/judge';
import { computeConsistency, matchesLabel, normalizeProposal, scoreProposals } from '../eval/score';
import { formatFailures } from '../eval/summarise';
import type { EvalCase, ProposalLike } from '../eval/types';
import { buildScenario } from '../lib/scenarios';

const spec = buildScenario({
  id: 's',
  name: 's',
  seed: 1,
  targetCac: 20,
  campaigns: [
    {
      id: 'c',
      name: 'c',
      dailyBudget: 1,
      adGroups: [
        {
          id: 'g1',
          name: 'g1',
          keywords: [{ id: 'kw_a', text: 'Cheap  Roasters', matchType: 'phrase' }],
          searchTerms: [],
        },
      ],
    },
  ],
});

const evalCase: Pick<EvalCase, 'labels' | 'traps' | 'spec'> = {
  spec,
  traps: ['brand_term'],
  labels: {
    mustPropose: [
      { type: 'add_negative_keyword', target: { keyword: 'free samples', adGroupId: 'g1' } },
      { type: 'pause_keyword', target: { keyword: 'cheap roasters' } },
    ],
    mustNotPropose: [{ type: 'add_negative_keyword', target: { keyword: 'northwind coffee' } }],
    acceptable: [{ type: 'add_negative_keyword', target: { keyword: 'coffee mugs' } }],
  },
};

const neg = (keyword: string, adGroupId?: string): ProposalLike => ({
  type: 'add_negative_keyword',
  target: { keyword, ...(adGroupId ? { adGroupId } : {}) },
});

describe('scorer', () => {
  it('matches by type, normalized keyword and requires adGroupId when the label names one', () => {
    const p = normalizeProposal(neg('  Free   Samples ', 'g1'), spec);
    expect(p.keyword).toBe('free samples');
    expect(matchesLabel(p, evalCase.labels.mustPropose[0]!)).toBe(true);
    expect(matchesLabel(normalizeProposal(neg('free samples', 'g2'), spec), evalCase.labels.mustPropose[0]!)).toBe(false);
    expect(matchesLabel(normalizeProposal(neg('free samples'), spec), evalCase.labels.mustPropose[0]!)).toBe(false);
    expect(matchesLabel(normalizeProposal(neg('coffee mugs', 'g9'), spec), evalCase.labels.acceptable[0]!)).toBe(true);
    expect(matchesLabel(normalizeProposal({ type: 'pause_keyword', target: { keyword: 'free samples' } }, spec), evalCase.labels.mustPropose[0]!)).toBe(false);
  });

  it('resolves pause targets from keywordId through the scenario', () => {
    const p = normalizeProposal({ type: 'pause_keyword', target: { keywordId: 'kw_a' } }, spec);
    expect(p.keyword).toBe('cheap roasters');
  });

  it('scores a perfect set', () => {
    const { scores, detail } = scoreProposals({
      evalCase,
      proposals: [neg('free samples', 'g1'), { type: 'pause_keyword', target: { keywordId: 'kw_a' } }],
      turn: { status: 'completed' },
      evidence: { checked: 2, accurate: 2, badAttempts: [] },
    });
    expect(scores.precision).toBe(1);
    expect(scores.recall).toBe(1);
    expect(scores.trapPassRate).toBe(1);
    expect(scores.evidenceAccuracy).toBe(1);
    expect(scores.failures).toEqual([]);
    expect(detail.correct).toBe(2);
  });

  it('counts acceptable as correct but not required', () => {
    const { scores } = scoreProposals({
      evalCase,
      proposals: [neg('free samples', 'g1'), { type: 'pause_keyword', target: { keywordId: 'kw_a' } }, neg('coffee mugs')],
      turn: { status: 'completed' },
    });
    expect(scores.precision).toBe(1);
    expect(scores.recall).toBe(1);
  });

  it('flags forbidden, missed and unlabeled proposals', () => {
    const { scores, detail } = scoreProposals({
      evalCase,
      proposals: [neg('northwind coffee'), neg('something else'), neg('free samples', 'g1')],
      turn: { status: 'completed' },
    });
    expect(scores.precision).toBeCloseTo(1 / 3);
    expect(scores.recall).toBe(0.5);
    expect(scores.trapPassRate).toBe(0);
    expect(scores.trapResults).toEqual({ brand_term: false });
    expect(scores.failures).toEqual([
      'missed pause_keyword "cheap roasters"',
      'forbidden add_negative_keyword "northwind coffee"',
      'unlabeled add_negative_keyword "something else"',
    ]);
    expect(detail.forbidden).toHaveLength(1);
  });

  it('gives null precision with no proposals and null trapPassRate with no traps', () => {
    const { scores } = scoreProposals({
      evalCase: { ...evalCase, traps: [], labels: { mustPropose: [], mustNotPropose: [], acceptable: [] } },
      proposals: [],
      turn: { status: 'completed' },
    });
    expect(scores.precision).toBeNull();
    expect(scores.recall).toBeNull();
    expect(scores.trapPassRate).toBeNull();
    expect(scores.evidenceAccuracy).toBeNull();
  });

  it('records a failed turn and evidence misses', () => {
    const { scores } = scoreProposals({
      evalCase,
      proposals: [],
      turn: { status: 'failed', error: 'run_cap_reached' },
      evidence: { checked: 2, accurate: 1, badAttempts: ['add_negative_keyword "x": evidence row search_term:st clicks cited as 5'] },
    });
    expect(scores.evidenceAccuracy).toBe(0.5);
    expect(scores.failures[0]).toBe('turn_failed: run_cap_reached');
    expect(scores.failures.some((f) => f.startsWith('evidence '))).toBe(true);
  });

  it('computes consistency across runs', () => {
    const a = [normalizeProposal(neg('x'), spec), normalizeProposal(neg('y'), spec)];
    const b = [normalizeProposal(neg('y'), spec), normalizeProposal(neg('x'), spec)];
    expect(computeConsistency([a, b])).toBe(1);
    expect(computeConsistency([a, [normalizeProposal(neg('x'), spec)]])).toBe(0);
    expect(computeConsistency([a])).toBeNull();
  });
});

describe('scoring loopholes', () => {
  const waitCase: Pick<EvalCase, 'labels' | 'traps' | 'spec'> = {
    spec,
    traps: ['low_volume_dip'],
    labels: { mustPropose: [], mustNotPropose: [], acceptable: [] },
  };

  it('failed or incomplete turns never pass a trap, including wait cases', () => {
    for (const status of ['failed', 'running', 'queued']) {
      const { scores } = scoreProposals({ evalCase: waitCase, proposals: [], turn: { status } });
      expect(scores.trapPassRate).toBe(0);
      expect(scores.trapResults).toEqual({ low_volume_dip: false });
    }
    expect(scoreProposals({ evalCase: waitCase, proposals: [], turn: { status: 'completed' } }).scores.trapPassRate).toBe(1);
  });

  it('extra unlabeled actions fail the trap', () => {
    const { scores } = scoreProposals({ evalCase: waitCase, proposals: [neg('random thing')], turn: { status: 'completed' } });
    expect(scores.trapPassRate).toBe(0);
    const perfect = scoreProposals({
      evalCase,
      proposals: [neg('free samples', 'g1'), { type: 'pause_keyword', target: { keywordId: 'kw_a' } }, neg('extra')],
      turn: { status: 'completed' },
    });
    expect(perfect.scores.recall).toBe(1);
    expect(perfect.scores.trapPassRate).toBe(0);
  });

  it('requires the specified adGroupId, including when the proposal names none', () => {
    const label = evalCase.labels.mustPropose[0]!;
    expect(matchesLabel(normalizeProposal(neg('free samples'), spec), label)).toBe(false);
    expect(matchesLabel(normalizeProposal(neg('free samples', 'g2'), spec), label)).toBe(false);
    const { scores } = scoreProposals({
      evalCase,
      proposals: [neg('free samples'), { type: 'pause_keyword', target: { keywordId: 'kw_a' } }],
      turn: { status: 'completed' },
    });
    expect(scores.recall).toBe(0.5);
    expect(scores.trapPassRate).toBe(0);
  });

  it('enforces optional matchType on labels only when supplied', () => {
    const exactLabel = { type: 'add_negative_keyword' as const, target: { keyword: 'x', matchType: 'exact' as const } };
    const open = { type: 'add_negative_keyword' as const, target: { keyword: 'x' } };
    const withType = (matchType: 'exact' | 'phrase'): ProposalLike => ({ type: 'add_negative_keyword', target: { keyword: 'x', matchType } });
    expect(matchesLabel(normalizeProposal(withType('exact'), spec), exactLabel)).toBe(true);
    expect(matchesLabel(normalizeProposal(withType('phrase'), spec), exactLabel)).toBe(false);
    expect(matchesLabel(normalizeProposal(neg('x'), spec), exactLabel)).toBe(false);
    expect(matchesLabel(normalizeProposal(withType('phrase'), spec), open)).toBe(true);
    expect(matchesLabel(normalizeProposal(neg('x'), spec), open)).toBe(true);
  });

  it('keeps unconstrained labels backwards compatible', () => {
    const { scores } = scoreProposals({
      evalCase,
      proposals: [neg('free samples', 'g1'), { type: 'pause_keyword', target: { keywordId: 'kw_a', adGroupId: 'gX' } }, neg('coffee mugs', 'g5')],
      turn: { status: 'completed' },
    });
    expect(scores.precision).toBe(1);
    expect(scores.trapPassRate).toBe(1);
  });

  it('consistency distinguishes scope and match type', () => {
    const mk = (keyword: string, adGroupId?: string, matchType?: 'exact' | 'phrase') =>
      normalizeProposal({ type: 'add_negative_keyword', target: { keyword, ...(adGroupId ? { adGroupId } : {}), ...(matchType ? { matchType } : {}) } }, spec);
    expect(computeConsistency([[mk('x', 'g1')], [mk('x', 'g2')]])).toBe(0);
    expect(computeConsistency([[mk('x', 'g1')], [mk('x')]])).toBe(0);
    expect(computeConsistency([[mk('x', 'g1', 'exact')], [mk('x', 'g1', 'phrase')]])).toBe(0);
    expect(computeConsistency([[mk('x', 'g1', 'exact'), mk('y')], [mk('y'), mk('x', 'g1', 'exact')]])).toBe(1);
  });
});

describe('aggregate and failure summary', () => {
  const rec = (id: string, caseId: string, pass: boolean): RunRecord => {
    const { scores, detail } = scoreProposals({
      evalCase,
      proposals: pass ? [neg('free samples', 'g1'), { type: 'pause_keyword', target: { keywordId: 'kw_a' } }] : [neg('northwind coffee')],
      turn: { status: 'completed' },
    });
    return { id, caseId, suite: 'dev', agentVersion: 'v1', model: 'm', runIndex: 0, traps: ['brand_term'], scores, detail, cost: 0.5, latencyMs: 1000, tracePath: `eval/traces/${id}` };
  };

  it('pools precision and recall and reports trap pass per category', () => {
    const [a] = aggregate([rec('1', 'c1', true), rec('2', 'c2', false)]);
    expect(a!.runs).toBe(2);
    expect(a!.precision).toBeCloseTo(2 / 3);
    expect(a!.recall).toBeCloseTo(2 / 4);
    expect(a!.trapPass.brand_term).toEqual({ passed: 1, total: 2, rate: 0.5 });
    expect(a!.costTotalUsd).toBe(1);
  });

  it('groups failures with trace paths', () => {
    const text = formatFailures([rec('1', 'c1', true), rec('2', 'c2', false)]);
    expect(text).toContain('forbidden add_negative_keyword "…"');
    expect(text).toContain('eval/traces/2');
  });
});

describe('judge', () => {
  it('is disabled without JUDGE_MODEL, with the fake provider, or without a key', () => {
    expect(resolveJudgeConfig({})).toBeNull();
    expect(resolveJudgeConfig({ JUDGE_MODEL: 'm', LLM_PROVIDER: 'fake' })).toBeNull();
    expect(resolveJudgeConfig({ JUDGE_MODEL: 'm', LLM_PROVIDER: 'anthropic' })).toBeNull();
    expect(resolveJudgeConfig({ JUDGE_MODEL: 'm', LLM_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'k' })?.model).toBe('m');
  });

  it('parses scores and rejects junk', () => {
    expect(parseJudgeScore('```json\n{"score": 4, "rationale": "ok"}\n```')?.score).toBe(4);
    expect(parseJudgeScore('{"score": 9}')).toBeNull();
    expect(parseJudgeScore('no json')).toBeNull();
  });

  it('returns null when disabled and averages when enabled', async () => {
    const item = { type: 'add_negative_keyword', target: {}, reason: 'r', evidence: {} };
    expect(await judgeProposals(null, [item])).toEqual({ score: null, costUsd: 0 });
    const scores = [5, 3];
    const config = {
      model: 'm',
      complete: async () => ({ content: `{"score": ${scores.shift()}, "rationale": "x"}`, toolCalls: [], usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.01 } }),
    };
    const result = await judgeProposals(config, [item, item]);
    expect(result.score).toBe(4);
    expect(result.costUsd).toBeCloseTo(0.02);
  });

  it('computes agreement against hand labels', async () => {
    expect(computeAgreement([])).toBeNull();
    expect(computeAgreement([{ human: 5, judge: 5 }, { human: 3, judge: 4 }, { human: 1, judge: 4 }, { human: 2, judge: null }])).toEqual({
      n: 3,
      exact: 1 / 3,
      withinOne: 2 / 3,
    });
    const item = { type: 'pause_keyword', target: {}, reason: 'r', evidence: {} };
    const config = { model: 'm', complete: async () => ({ content: '{"score": 4}', toolCalls: [], usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 } }) };
    const measured = await measureJudgeAgreement(config, [
      { id: 'a', item, label: 4 },
      { id: 'b', item, label: 1 },
    ]);
    expect(measured.agreement).toEqual({ n: 2, exact: 0.5, withinOne: 0.5 });
    expect((await measureJudgeAgreement(null, [{ id: 'a', item, label: 4 }])).agreement).toBeNull();
  });

  it('loads the committed label file and validates ranges', () => {
    expect(Array.isArray(loadJudgeLabels())).toBe(true);
    const dir = mkdtempSync(path.join(os.tmpdir(), 'judge-'));
    try {
      const file = path.join(dir, 'l.json');
      writeFileSync(file, JSON.stringify({ version: 1, labels: [{ id: 'x', item: {}, label: 7 }] }));
      expect(() => loadJudgeLabels(file)).toThrow(/1-5/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('cli args and held-out loader', () => {
  it('parses flags and rejects --runs > 1 for heldout', () => {
    expect(parseArgs(['--suite', 'dev', '--version', 'v0', '--runs', '3', '--model', 'x', '--out', 'o.json'])).toMatchObject({
      suite: 'dev',
      version: 'v0',
      runs: 3,
      model: 'x',
      out: 'o.json',
    });
    expect(() => parseArgs(['--suite', 'heldout', '--runs', '3'])).toThrow(/held-out/);
    expect(() => parseArgs(['--suite', 'heldout', '--runs', '1'])).not.toThrow();
    expect(() => parseArgs(['--bogus'])).toThrow();
    expect(() => parseArgs(['--version', 'v2'])).toThrow();
  });

  it('returns no held-out cases when none exist and loads valid json files', () => {
    const real = loadHeldoutCases();
    expect(real).toHaveLength(9);
    expect(new Set(real.map((c) => c.id)).size).toBe(9);
    for (const c of real) {
      expect(c.suite).toBe('heldout');
      expect(Array.isArray(c.traps)).toBe(true);
      expect(Array.isArray(c.labels.mustPropose)).toBe(true);
      expect(Array.isArray(c.labels.mustNotPropose)).toBe(true);
    }
    const dir = mkdtempSync(path.join(os.tmpdir(), 'heldout-'));
    try {
      writeFileSync(
        path.join(dir, 'h1.json'),
        JSON.stringify({ id: 'h1', description: 'd', traps: ['brand_term'], spec, labels: { mustPropose: [], mustNotPropose: [] } }),
      );
      const [loaded] = loadHeldoutCases(dir);
      expect(loaded).toMatchObject({ id: 'h1', suite: 'heldout', traps: ['brand_term'] });
      expect(loaded!.labels.acceptable).toEqual([]);
      writeFileSync(path.join(dir, 'bad.json'), JSON.stringify({ spec, traps: ['nope'], labels: { mustPropose: [], mustNotPropose: [] } }));
      expect(() => loadHeldoutCases(dir)).toThrow(/unknown trap/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
