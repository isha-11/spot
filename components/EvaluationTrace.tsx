import report from '../eval/intent/results/dev-live-verified.json';
import { PredictionGrid } from './PredictionGrid';

const queries = report.cases.flatMap(c => c.queries.map(q => ({
  id: `${c.id} / ${q.id}`,
  text: q.text,
  expected: q.expected,
  baseline: q.predictions['llm-raw'].map(p => p.final),
  raw: q.predictions.spot.map(p => p.raw),
  final: q.predictions.spot.map(p => p.final),
})));

export function EvaluationTrace() {
  return <PredictionGrid queries={queries} runs={report.runs} />;
}
