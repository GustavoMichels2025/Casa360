CREATE TABLE IF NOT EXISTS casa360.indicator_admins (
  account_id uuid PRIMARY KEY REFERENCES casa360.accounts(id) ON DELETE CASCADE
);

REVOKE ALL ON TABLE casa360.indicator_admins FROM PUBLIC, casa360_runtime;
GRANT SELECT ON TABLE casa360.indicator_admins TO casa360_runtime;
