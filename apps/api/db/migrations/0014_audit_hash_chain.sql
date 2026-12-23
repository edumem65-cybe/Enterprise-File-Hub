-- Tamper-evident audit chain (see apps/api/src/audit/chain.ts).
-- Columns are nullable on purpose: rows written before this migration have no hash and are reported as
-- "missing_hash" by the verifier instead of being rewritten, so history is never silently changed.
ALTER TABLE audit_events
  ADD COLUMN IF NOT EXISTS prev_hash text,
  ADD COLUMN IF NOT EXISTS row_hash text;

CREATE INDEX IF NOT EXISTS audit_events_row_hash_idx ON audit_events (row_hash);
