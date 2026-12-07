-- Legal hold provenance, retention indexes and database-level protection.
ALTER TABLE files
  ADD COLUMN legal_hold_set_at timestamptz,
  ADD COLUMN legal_hold_set_by uuid REFERENCES users(id),
  ADD COLUMN legal_hold_reason text;

CREATE INDEX files_trash_retention_idx ON files (deleted_at)
  WHERE status='trashed' AND legal_hold=false;
CREATE INDEX file_versions_retention_idx ON file_versions (created_at)
  WHERE immutable_until IS NULL;

CREATE FUNCTION files_prevent_legal_hold_delete() RETURNS trigger AS $$
BEGIN
  IF OLD.legal_hold THEN
    RAISE EXCEPTION 'legal hold prevents file deletion';
  END IF;
  RETURN OLD;
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER files_legal_hold_no_delete
  BEFORE DELETE ON files
  FOR EACH ROW EXECUTE FUNCTION files_prevent_legal_hold_delete();

CREATE FUNCTION versions_prevent_held_or_immutable_delete() RETURNS trigger AS $$
DECLARE held boolean;
BEGIN
  SELECT legal_hold INTO held FROM files WHERE id=OLD.file_id;
  IF COALESCE(held,false) THEN
    RAISE EXCEPTION 'legal hold prevents version deletion';
  END IF;
  IF OLD.immutable_until IS NOT NULL AND OLD.immutable_until>now() THEN
    RAISE EXCEPTION 'immutable period prevents version deletion';
  END IF;
  RETURN OLD;
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER file_versions_immutable_no_delete
  BEFORE DELETE ON file_versions
  FOR EACH ROW EXECUTE FUNCTION versions_prevent_held_or_immutable_delete();
