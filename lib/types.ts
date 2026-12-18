export type TurnStatus = 'queued' | 'running' | 'completed' | 'failed';
export type AgentVersion = 'v0' | 'v1';
export type ProposalState =
  | 'proposed'
  | 'awaiting_approval'
  | 'validator_rejected'
  | 'approved'
  | 'edited'
  | 'rejected'
  | 'applying'
  | 'confirmed'
  | 'partially_applied'
  | 'failed';
export type ChangeType = 'add_negative_keyword' | 'pause_keyword';
export type DecisionAction = 'approve' | 'edit' | 'reject';

export type ProposalTarget = {
  accountId: string;
  adGroupId?: string;
  keywordId?: string;
  keyword?: string;
  matchType?: 'exact' | 'phrase' | 'broad';
};

export type EvidenceRow = {
  source: 'search_term' | 'keyword' | 'account';
  id: string;
  values: Record<string, string | number | null>;
};

export type ProposalEvidence = {
  rows: EvidenceRow[];
  metrics: Record<string, string | number>;
  window: { from: string; to: string };
};

export type Proposal = {
  id: string;
  turnId: string;
  accountId: string;
  type: ChangeType;
  target: ProposalTarget;
  reason: string;
  evidence: ProposalEvidence;
  state: ProposalState;
  validatorNotes: string[];
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
};

export type Turn = {
  id: string;
  accountId: string;
  visitorId: string | null;
  agentVersion: AgentVersion;
  status: TurnStatus;
  model: string | null;
  leaseOwner: string | null;
  leaseExpiresAt: string | null;
  costUsd: number;
  tokensIn: number;
  tokensOut: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
};

export type TurnEvent = {
  id: number;
  turnId: string;
  seq: number;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
};

export type Decision = {
  id: string;
  proposalId: string;
  action: DecisionAction;
  note: string | null;
  editedPayload: ProposalTarget | null;
  createdAt: string;
};

export type LedgerEntry = {
  id: string;
  proposalId: string;
  idempotencyKey: string;
  requested: Record<string, unknown>;
  confirmed: Record<string, unknown> | null;
  outcome: 'confirmed' | 'partially_applied' | 'failed' | 'pending';
  attempts: number;
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

export type DailyMetric = {
  date: string; // YYYY-MM-DD
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionValue: number;
  leadQuality?: number; // 0..1
};

export type Keyword = {
  id: string;
  text: string;
  matchType: 'exact' | 'phrase' | 'broad';
  status: 'enabled' | 'paused';
  metrics: DailyMetric[];
};

export type SearchTerm = {
  id: string;
  text: string;
  keywordId: string;
  metrics: DailyMetric[];
};

export type AdGroup = {
  id: string;
  name: string;
  keywords: Keyword[];
  searchTerms: SearchTerm[];
};

export type Campaign = {
  id: string;
  name: string;
  dailyBudget: number;
  adGroups: AdGroup[];
};

export type NegativeKeyword = {
  id: string;
  keyword: string;
  matchType: 'exact' | 'phrase' | 'broad';
  adGroupId: string | null;
  createdAt: string;
};

export type ScenarioSpec = {
  id: string;
  name: string;
  seed: number;
  asOf: string; // YYYY-MM-DD, last day of generated data
  currency: 'USD';
  targetCac: number;
  brandTerms: string[];
  campaigns: Campaign[];
  negatives?: NegativeKeyword[];
};

export type AccountMeta = {
  accountId: string;
  name: string;
  currency: string;
  targetCac: number;
  asOf: string;
  brandTerms: string[];
};

export type AccountSummary = {
  accountId: string;
  name: string;
  currency: string;
  targetCac: number;
  window: { from: string; to: string };
  totals: MetricTotals;
  campaigns: Array<{
    campaignId: string;
    name: string;
    totals: MetricTotals;
    adGroups: Array<{ adGroupId: string; name: string; totals: MetricTotals }>;
  }>;
};

export type MetricTotals = {
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionValue: number;
  ctr: number;
  cpa: number | null;
  roas: number | null;
  days: number;
  leadQuality: number | null;
};
