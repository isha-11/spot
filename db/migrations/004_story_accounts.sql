ALTER TABLE intent_accounts ADD COLUMN IF NOT EXISTS story text NOT NULL DEFAULT 'northwind';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'intent_accounts'::regclass AND conname = 'intent_accounts_story_check'
  ) THEN
    ALTER TABLE intent_accounts
      ADD CONSTRAINT intent_accounts_story_check CHECK (story IN ('northwind', 'northpeak', 'coolbreeze'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS intent_accounts_visitor_story_key ON intent_accounts (visitor_id, story);

ALTER TABLE intent_accounts DROP CONSTRAINT IF EXISTS intent_accounts_visitor_id_key;
