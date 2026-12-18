import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { closeDb, query } from '../lib/db';
import { aggregate, formatAggregate, type RunRecord } from './aggregate';
import { RESULTS_DIR } from './trace';
import type { EvalScores } from './types';

export type FailureGroup = { pattern: string; count: number; examples: Array<{ caseId: string; runId: string; tracePath: string | null }> };

export function summariseFailures(records: RunRecord[]): FailureGroup[] {
  const groups = new Map<string, FailureGroup>();
  for (const r of records) {
    for (const failure of r.scores.failures) {
      const pattern = failure.replace(/"[^"]*"/g, '"…"');
      const key = `${pattern}`;
      const group = groups.get(key) ?? { pattern, count: 0, examples: [] };
      group.count += 1;
      if (group.examples.length < 5) group.examples.push({ caseId: r.caseId, runId: r.id, tracePath: r.tracePath });
      groups.set(key, group);
    }
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

export function formatFailures(records: RunRecord[]): string {
  const lines: string[] = [];
  for (const a of aggregate(records)) lines.push(formatAggregate(a), '');
  const groups = summariseFailures(records);
  if (groups.length === 0) lines.push('no failures');
  for (const g of groups) {
    lines.push(`${g.count}x ${g.pattern}`);
    for (const e of g.examples) lines.push(`    ${e.caseId}  ${e.tracePath ?? '(no trace)'}`);
  }
  const failing = records.filter((r) => r.scores.failures.length > 0);
  lines.push('', `${failing.length} of ${records.length} runs have at least one failure`);
  return lines.join('\n');
}

async function fromDb(): Promise<RunRecord[]> {
  const result = await query<{
    id: string; case_id: string; suite: 'dev' | 'heldout'; agent_version: 'v0' | 'v1'; model: string;
    run_index: number; scores: EvalScores; cost: string; latency_ms: number; trace_path: string | null;
  }>('SELECT * FROM eval_runs ORDER BY created_at DESC');
  return result.rows.map((row) => ({
    id: row.id, caseId: row.case_id, suite: row.suite, agentVersion: row.agent_version, model: row.model,
    runIndex: row.run_index, traps: [], scores: row.scores, detail: null, cost: Number(row.cost),
    latencyMs: row.latency_ms, tracePath: row.trace_path,
  }));
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  let records: RunRecord[];
  if (argv.includes('--db')) {
    records = await fromDb();
    await closeDb();
  } else {
    const file = argv.find((a) => !a.startsWith('--')) ?? path.join(RESULTS_DIR, 'latest.json');
    records = (JSON.parse(readFileSync(file, 'utf8')) as { runs: RunRecord[] }).runs;
  }
  console.log(formatFailures(records));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
