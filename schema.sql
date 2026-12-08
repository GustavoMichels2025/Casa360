CREATE TABLE casa360.ledger (
  owner uuid PRIMARY KEY REFERENCES casa360.accounts ON DELETE CASCADE,
  revision integer NOT NULL DEFAULT 0,
  data jsonb NOT NULL DEFAULT '{"entries":[],"cards":[],"categories":[]}'
);
CREATE TABLE casa360.attempts (
  bucket text PRIMARY KEY,
  slot bigint NOT NULL,
  count integer NOT NULL
);
ALTER TABLE casa360.ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE casa360.ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY account_scope ON casa360.ledger
  USING (owner = nullif(current_setting('casa360.owner', true), '')::uuid)
  WITH CHECK (owner = nullif(current_setting('casa360.owner', true), '')::uuid);
