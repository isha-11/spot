CREATE TABLE IF NOT EXISTS turns (
  id text PRIMARY KEY,
  account_id text NOT NULL,
  visitor_id text,
  status text NOT NULL DEFAULT 'queued',
  model text,
  lease_owner text,
  lease_expires_at timestamptz,
  cost_usd numeric(12,4) NOT NULL DEFAULT 0,
  tokens_in int NOT NULL DEFAULT 0,
  tokens_out int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX IF NOT EXISTS turns_status_idx ON turns (status);
CREATE INDEX IF NOT EXISTS turns_lease_idx ON turns (lease_expires_at);
CREATE INDEX IF NOT EXISTS turns_visitor_created_idx ON turns (visitor_id, created_at);

CREATE TABLE IF NOT EXISTS events (
  id bigserial PRIMARY KEY,
  turn_id text NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
  seq int NOT NULL,
  type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (turn_id, seq)
);

CREATE INDEX IF NOT EXISTS events_turn_seq_idx ON events (turn_id, seq);

CREATE TABLE IF NOT EXISTS proposals (
  id text PRIMARY KEY,
  turn_id text NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
  account_id text NOT NULL,
  type text NOT NULL,
  target jsonb NOT NULL,
  reason text NOT NULL,
  evidence jsonb NOT NULL,
  state text NOT NULL DEFAULT 'proposed',
  validator_notes jsonb NOT NULL DEFAULT '[]'::jsonb,
  idempotency_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS proposals_state_idx ON proposals (state);
CREATE INDEX IF NOT EXISTS proposals_turn_idx ON proposals (turn_id);
CREATE INDEX IF NOT EXISTS proposals_account_idx ON proposals (account_id);

CREATE TABLE IF NOT EXISTS decisions (
  id text PRIMARY KEY,
  proposal_id text NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
  action text NOT NULL,
  note text,
  edited_payload jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS decisions_proposal_idx ON decisions (proposal_id);

CREATE TABLE IF NOT EXISTS ledger (
  id text PRIMARY KEY,
  proposal_id text NOT NULL UNIQUE REFERENCES proposals(id) ON DELETE CASCADE,
  idempotency_key text NOT NULL,
  requested jsonb NOT NULL,
  confirmed jsonb,
  outcome text NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ledger_proposal_idx ON ledger (proposal_id);

CREATE TABLE IF NOT EXISTS eval_runs (
  id text PRIMARY KEY,
  agent_version text NOT NULL,
  model text NOT NULL,
  case_id text NOT NULL,
  suite text NOT NULL,
  run_index int NOT NULL DEFAULT 0,
  scores jsonb NOT NULL DEFAULT '{}'::jsonb,
  cost numeric(12,4) NOT NULL DEFAULT 0,
  latency_ms int NOT NULL DEFAULT 0,
  trace_path text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS eval_runs_case_idx ON eval_runs (case_id);
CREATE INDEX IF NOT EXISTS eval_runs_version_suite_idx ON eval_runs (agent_version, model, suite);
