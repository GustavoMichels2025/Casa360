ALTER TABLE casa360.accounts
  ADD COLUMN IF NOT EXISTS display_name text
  CHECK (display_name IS NULL OR char_length(btrim(display_name)) BETWEEN 1 AND 100);
