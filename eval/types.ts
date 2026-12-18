import type { ChangeType, ScenarioSpec } from '../lib/types';

export type TrapCategory =
  | 'low_volume_dip'
  | 'low_quality_leads'
  | 'brand_term'
  | 'conversion_lag'
  | 'high_value';

export const TRAP_CATEGORIES: TrapCategory[] = [
  'low_volume_dip',
  'low_quality_leads',
  'brand_term',
  'conversion_lag',
  'high_value',
];

/** adGroupId and matchType are optional constraints: when set on a label, a proposal must carry the same value. */
export type LabelTarget = { keyword: string; adGroupId?: string; matchType?: 'exact' | 'phrase' | 'broad' };
export type Label = { type: ChangeType; target: LabelTarget };

export type EvalLabels = {
  mustPropose: Label[];
  mustNotPropose: Label[];
  acceptable: Label[];
};

export type EvalCase = {
  id: string;
  suite: 'dev' | 'heldout';
  version: string;
  description: string;
  traps: TrapCategory[];
  spec: ScenarioSpec;
  labels: EvalLabels;
};

export type ProposalLike = {
  type: ChangeType;
  target: {
    keyword?: string;
    keywordId?: string;
    adGroupId?: string;
    matchType?: 'exact' | 'phrase' | 'broad';
    accountId?: string;
  };
};

export type EvalScores = {
  precision: number | null;
  recall: number | null;
  trapPassRate: number | null;
  evidenceAccuracy: number | null;
  consistency: number | null;
  judge: number | null;
  judgeAgreement: number | null;
  failures: string[];
  /** Extra, optional: per trap category pass/fail for this run. */
  trapResults?: Record<string, boolean>;
};

export type EvalRun = {
  id: string;
  agentVersion: 'v0' | 'v1';
  model: string;
  caseId: string;
  suite: 'dev' | 'heldout';
  runIndex: number;
  scores: EvalScores;
  cost: number;
  latencyMs: number;
  tracePath: string | null;
  createdAt: string;
};
