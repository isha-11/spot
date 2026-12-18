import { mkdtempSync, existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { GET } from '../app/api/evals/route';
import { runMigrations } from '../db/migrate';
import { devCases } from '../eval/cases';
import { main } from '../eval/cli';
import { runCase } from '../eval/run';
import type { EvalCase } from '../eval/types';
import { buildInitialMessages } from '../lib/agent/prompt';
import { closeDb, query } from '../lib/db';
import { agentToolNamesFor, AGENT_TOOL_NAMES, type CompleteRequest, type CompleteResponse } from '../lib/llm';
import type { WasteCandidates } from '../lib/agent/waste';
import { dbAvailable } from './helpers/db';
import { startMockServer, type MockServer } from './helpers/mock-server';
import { MockAdsClient } from '../lib/mock-ads-client';

const TOKEN = 'test-token';

function caseById(id: string): EvalCase {
  const found = devCases.find((c) => c.id === id);
  if (!found) throw new Error(id);
  return found;
}

const usage = { inputTokens: 100, outputTokens: 20, costUsd: 0.001 };

/** Test-only scripted model that proposes whatever get_waste_candidates flags. Not used for any score claim. */
function wasteFollowingModel(request: CompleteRequest): CompleteResponse {
  const toolMessage = request.messages.find((m) => m.role === 'tool' && m.name === 'get_waste_candidates');
  if (!toolMessage || toolMessage.role !== 'tool') {
    return { content: '', toolCalls: [{ id: 'c1', name: 'get_waste_candidates', args: {} }], usage };
  }
  if (request.messages.some((m) => m.role === 'tool' && m.name === 'propose_change')) {
    return { content: 'Done.', toolCalls: [], usage };
  }
  const waste = JSON.parse(toolMessage.content) as WasteCandidates;
  const toolCalls = waste.searchTerms
    .filter((s) => s.flags.negativeCandidate)
    .map((s, i) => ({
      id: `p${i}`,
      name: 'propose_change',
      args: {
        type: 'add_negative_keyword',
        target: { accountId: waste.accountId, keyword: s.text, matchType: 'phrase', adGroupId: s.adGroupId },
        reason: `${s.fullWindow.clicks} clicks, ${s.judgedWindow.conversions} judged conversions`,
        evidence: {
          rows: [{ source: 'search_term', id: s.searchTermId, values: { ...s.fullWindow } }],
          metrics: { clicks: s.fullWindow.clicks, cost: s.fullWindow.cost },
          window: waste.fullWindow,
        },
      },
    }));
  return { content: '', toolCalls, usage };
}

describe('v1 tool availability (no database)', () => {
  it('v0 keeps raw tools, v1 adds get_waste_candidates', () => {
    expect(AGENT_TOOL_NAMES).not.toContain('get_waste_candidates');
    expect(agentToolNamesFor('v0')).toEqual(AGENT_TOOL_NAMES);
    expect(agentToolNamesFor('v1')).toEqual([...AGENT_TOOL_NAMES, 'get_waste_candidates']);
  });

  it('v1 prompt mentions the tool, v0 prompt does not', () => {
    const meta = { accountId: 'a', name: 'n', currency: 'USD', targetCac: 20, asOf: '2026-12-16', brandTerms: [] };
    const windows = { asOf: '2026-12-16', from: '2026-11-17', to: '2026-12-16', judgedFrom: '2026-11-17', judgedTo: '2026-12-13' };
    expect(buildInitialMessages('v1', meta, windows)[0]!.content).toContain('get_waste_candidates');
    expect(buildInitialMessages('v0', meta, windows)[0]!.content).not.toContain('get_waste_candidates');
  });
});

describe.runIf(dbAvailable)('eval pipeline', () => {
  let server: MockServer;
  let mockAds: MockAdsClient;
  let tracesDir: string;
  const runIds: string[] = [];

  beforeAll(async () => {
    await runMigrations();
    server = await startMockServer({ staticToken: TOKEN });
    mockAds = new MockAdsClient({ baseUrl: server.url, token: TOKEN });
    tracesDir = mkdtempSync(path.join(os.tmpdir(), 'eval-traces-'));
  });
  afterAll(async () => {
    await server.close();
    rmSync(tracesDir, { recursive: true, force: true });
    await closeDb();
  });
  afterEach(async () => {
    await query('DELETE FROM eval_runs WHERE id = ANY($1::text[])', [runIds.splice(0)]);
  });

  it('runs a case end to end with the v1 waste tool and scores it', async () => {
    const outcome = await runCase({
      evalCase: caseById('dev-act-negative'),
      version: 'v1',
      model: 'fake-model',
      runIndex: 0,
      mockAds,
      complete: async (request) => wasteFollowingModel(request),
      tracesDir,
    });
    await query('DELETE FROM turns WHERE id = $1', [outcome.turn.id]);
    expect(outcome.turn.status).toBe('completed');
    expect(outcome.proposals).toHaveLength(1);
    expect(outcome.scores).toMatchObject({ precision: 1, recall: 1, evidenceAccuracy: 1, failures: [] });
    expect(outcome.events.some((e) => e.type === 'tool.result' && (e.payload as { name?: string }).name === 'get_waste_candidates')).toBe(true);

    const files = readdirSync(outcome.tracePath);
    expect(files).toEqual(expect.arrayContaining(['run.json', 'events.jsonl', 'prompt.system.txt', 'prompt.user.txt', 'proposals.json', 'steps']));
    expect(readdirSync(path.join(outcome.tracePath, 'steps'))).toEqual(
      expect.arrayContaining(['01-model.json', '01-get_waste_candidates-1.json']),
    );
    const run = JSON.parse(readFileSync(path.join(outcome.tracePath, 'run.json'), 'utf8'));
    expect(run.caseId).toBe('dev-act-negative');
  });

  it('scores a forbidden proposal and bad evidence as failures', async () => {
    const outcome = await runCase({
      evalCase: caseById('dev-brand-poor-stats'),
      version: 'v1',
      model: 'fake-model',
      runIndex: 0,
      mockAds,
      tracesDir,
      complete: async (request) => {
        if (request.messages.some((m) => m.role === 'tool' && m.name === 'propose_change')) {
          return { content: 'Done.', toolCalls: [], usage };
        }
        return {
          content: '',
          toolCalls: [
            {
              id: 'bad',
              name: 'propose_change',
              args: {
                type: 'add_negative_keyword',
                target: { keyword: 'northwind coffee', matchType: 'phrase', adGroupId: 'g1' },
                reason: 'looks wasteful',
                evidence: {
                  rows: [{ source: 'search_term', id: 'st_brand', values: { clicks: 999 } }],
                  metrics: {},
                  window: { from: '2026-11-17', to: '2026-12-16' },
                },
              },
            },
          ],
          usage,
        };
      },
    });
    await query('DELETE FROM turns WHERE id = $1', [outcome.turn.id]);
    expect(outcome.proposals).toHaveLength(0);
    expect(outcome.scores.evidenceAccuracy).toBe(0);
    expect(outcome.scores.recall).toBe(0);
    expect(outcome.scores.failures.some((f) => f.startsWith('evidence '))).toBe(true);
  });

  it('v0 cannot call get_waste_candidates', async () => {
    const outcome = await runCase({
      evalCase: caseById('dev-act-negative'),
      version: 'v0',
      model: 'fake-model',
      runIndex: 0,
      mockAds,
      tracesDir,
      complete: async (request) => {
        expect(request.tools?.map((t) => t.name)).not.toContain('get_waste_candidates');
        if (request.messages.some((m) => m.role === 'tool')) return { content: 'Done.', toolCalls: [], usage };
        return { content: '', toolCalls: [{ id: 'w', name: 'get_waste_candidates', args: {} }], usage };
      },
    });
    await query('DELETE FROM turns WHERE id = $1', [outcome.turn.id]);
    const result = outcome.events.find((e) => e.type === 'tool.result');
    expect((result!.payload as { ok: boolean }).ok).toBe(false);
    expect(existsSync(outcome.tracePath)).toBe(true);
  });

  it('refuses to start once SPEND_CAP_USD is reached and when held-out has no cases', async () => {
    runIds.push('eval_test_spend');
    await query(
      `INSERT INTO eval_runs (id, agent_version, model, case_id, suite, run_index, scores, cost, latency_ms)
       VALUES ('eval_test_spend', 'v1', 'spend-test', 'c', 'dev', 0, '{}'::jsonb, 5, 1)`,
    );
    const previous = process.env.SPEND_CAP_USD;
    process.env.SPEND_CAP_USD = '0.5';
    try {
      expect(await main(['--suite', 'dev', '--only', 'dev-act-negative'])).toBe(3);
    } finally {
      if (previous === undefined) delete process.env.SPEND_CAP_USD;
      else process.env.SPEND_CAP_USD = previous;
    }
    const emptyHeldout = mkdtempSync(path.join(os.tmpdir(), 'heldout-empty-'));
    const previousHeldoutDir = process.env.HELDOUT_DIR;
    process.env.HELDOUT_DIR = emptyHeldout;
    try {
      expect(await main(['--suite', 'heldout'])).toBe(2);
    } finally {
      if (previousHeldoutDir === undefined) delete process.env.HELDOUT_DIR;
      else process.env.HELDOUT_DIR = previousHeldoutDir;
      rmSync(emptyHeldout, { recursive: true, force: true });
    }
    await expect(main(['--suite', 'heldout', '--runs', '2'])).rejects.toThrow(/held-out/);
  });

  it('GET /api/evals returns rows newest first in contract shape', async () => {
    const ids = ['eval_test_a', 'eval_test_b'];
    runIds.push(...ids);
    for (const [i, id] of ids.entries()) {
      await query(
        `INSERT INTO eval_runs (id, agent_version, model, case_id, suite, run_index, scores, cost, latency_ms, trace_path, created_at)
         VALUES ($1, 'v1', 'api-test-model', 'case-x', 'dev', $2, $3::jsonb, 0.25, 1200, 'eval/traces/x', now() + ($4 || ' seconds')::interval)`,
        [id, i, JSON.stringify({ precision: 1, recall: 0.5, failures: ['missed x'] }), String(i + 1000)],
      );
    }
    const response = await GET(new Request('http://localhost/api/evals'));
    const body = (await response.json()) as { runs: Array<Record<string, unknown>> };
    const mine = body.runs.filter((r) => r.model === 'api-test-model');
    expect(mine.map((r) => r.id)).toEqual(['eval_test_b', 'eval_test_a']);
    expect(mine[0]).toMatchObject({
      agentVersion: 'v1',
      caseId: 'case-x',
      suite: 'dev',
      runIndex: 1,
      cost: 0.25,
      latencyMs: 1200,
      tracePath: 'eval/traces/x',
      scores: { precision: 1, recall: 0.5, trapPassRate: null, evidenceAccuracy: null, consistency: null, judge: null, judgeAgreement: null, failures: ['missed x'] },
    });
    const bad = await GET(new Request('http://localhost/api/evals?suite=nope'));
    expect(bad.status).toBe(400);
  });
});
