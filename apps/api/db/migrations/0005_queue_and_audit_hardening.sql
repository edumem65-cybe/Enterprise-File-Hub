-- Operational correctness for the database-backed scan queue and upload metadata.
ALTER TABLE outbox
  ADD COLUMN locked_until timestamptz,
  ADD COLUMN attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  ADD COLUMN last_error text;

ALTER TABLE upload_sessions ALTER COLUMN blob_key SET NOT NULL;

-- One durable status row per version; outbox deliveries may be retried independently.
CREATE UNIQUE INDEX scan_jobs_version_uq ON scan_jobs (file_version_id);
ALTER TABLE scan_jobs ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

-- Audit is append-only at the database boundary as well as in application code.
CREATE FUNCTION audit_events_reject_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only';
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_events_no_update_delete
  BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION audit_events_reject_mutation();

CREATE TRIGGER audit_events_no_truncate
  BEFORE TRUNCATE ON audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION audit_events_reject_mutation();
