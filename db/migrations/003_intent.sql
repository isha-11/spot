CREATE TABLE IF NOT EXISTS intent_accounts (
  account_id text PRIMARY KEY,
  visitor_id text NOT NULL UNIQUE,
  input jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS intent_audits (
  turn_id text PRIMARY KEY REFERENCES turns(id) ON DELETE CASCADE,
  input jsonb NOT NULL,
  existing jsonb NOT NULL DEFAULT '[]'::jsonb,
  fingerprint text NOT NULL,
  raw jsonb,
  findings jsonb,
  blocked jsonb
);

ALTER TABLE proposals ADD COLUMN IF NOT EXISTS intent_query_id text;
