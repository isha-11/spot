import type { EvalRun } from './types';

export type EvalRow = {
  id: string;
  agent_version: 'v0' | 'v1';
  model: string;
  case_id: string;
  suite: 'dev' | 'heldout';
  run_index: number;
  scores: EvalRun['scores'];
  cost: string | number;
  latency_ms: number;
  trace_path: string | null;
  created_at: Date | string;
};

export function mapEvalRow(row: EvalRow): EvalRun {
  const scores = row.scores ?? ({} as EvalRun['scores']);
  return {
    id: row.id,
    agentVersion: row.agent_version,
    model: row.model,
    caseId: row.case_id,
    suite: row.suite,
    runIndex: Number(row.run_index),
    scores: {
      precision: scores.precision ?? null,
      recall: scores.recall ?? null,
      trapPassRate: scores.trapPassRate ?? null,
      evidenceAccuracy: scores.evidenceAccuracy ?? null,
      consistency: scores.consistency ?? null,
      judge: scores.judge ?? null,
      judgeAgreement: scores.judgeAgreement ?? null,
      failures: Array.isArray(scores.failures) ? scores.failures : [],
      ...(scores.trapResults ? { trapResults: scores.trapResults } : {}),
    },
    cost: Number(row.cost ?? 0),
    latencyMs: Number(row.latency_ms ?? 0),
    tracePath: row.trace_path,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : new Date(row.created_at).toISOString(),
  };
}

