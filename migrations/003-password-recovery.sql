BEGIN;
CREATE TABLE IF NOT EXISTS casa360.password_resets (
  account_id uuid PRIMARY KEY REFERENCES casa360.accounts(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  requested_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
REVOKE ALL ON TABLE casa360.password_resets FROM PUBLIC, casa360_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE casa360.password_resets TO casa360_runtime;

CREATE OR REPLACE FUNCTION casa360.complete_password_reset(reset_hash text, new_password_hash text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $reset$
  WITH used AS (
    DELETE FROM casa360.password_resets
    WHERE token_hash = reset_hash AND expires_at > now()
    RETURNING account_id
  ), changed AS (
    UPDATE casa360.accounts a SET password_hash = new_password_hash
    FROM used WHERE a.id = used.account_id RETURNING a.id
  ), revoked AS (
    DELETE FROM casa360.sessions s USING changed WHERE s.user_id = changed.id
  )
  SELECT EXISTS (SELECT 1 FROM changed);
$reset$;
REVOKE ALL ON FUNCTION casa360.complete_password_reset(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION casa360.complete_password_reset(text, text) TO casa360_runtime;
COMMIT;
