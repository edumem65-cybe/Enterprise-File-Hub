-- Phase 4-6 foundation: governed documents, review workflow, content indexing and saved searches.
-- File bytes remain in object/filesystem storage; this migration stores metadata and extracted text only.

CREATE TABLE document_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_unit_id uuid REFERENCES org_units(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  description text,
  numbering_prefix text NOT NULL DEFAULT '',
  numbering_next bigint NOT NULL DEFAULT 1 CHECK (numbering_next > 0),
  numbering_width smallint NOT NULL DEFAULT 6 CHECK (numbering_width BETWEEN 1 AND 18),
  requires_review boolean NOT NULL DEFAULT false,
  default_validity_days integer CHECK (default_validity_days IS NULL OR default_validity_days > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (org_unit_id, code)
);
CREATE INDEX document_types_scope_idx ON document_types (org_unit_id, is_active);

ALTER TABLE files
  ADD COLUMN document_type_id uuid REFERENCES document_types(id),
  ADD COLUMN document_number text,
  ADD COLUMN document_status text NOT NULL DEFAULT 'draft'
    CHECK (document_status IN ('draft','in_review','approved','rejected','expired','archived')),
  ADD COLUMN valid_until timestamptz,
  ADD COLUMN archived_at timestamptz,
  ADD COLUMN document_metadata jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(document_metadata) = 'object');
CREATE UNIQUE INDEX files_document_number_scope_idx
  ON files (document_type_id, document_number)
  WHERE document_number IS NOT NULL AND status <> 'purged';
CREATE INDEX files_document_expiry_idx ON files (valid_until)
  WHERE valid_until IS NOT NULL AND status IN ('active','trashed');
CREATE INDEX files_document_status_idx ON files (document_status, updated_at DESC)
  WHERE status = 'active';

CREATE TABLE document_metadata_definitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_type_id uuid NOT NULL REFERENCES document_types(id) ON DELETE CASCADE,
  field_key text NOT NULL CHECK (field_key ~ '^[a-z][a-z0-9_]{1,62}$'),
  label text NOT NULL,
  value_type text NOT NULL CHECK (value_type IN ('text','number','date','boolean','select','multi_select')),
  is_required boolean NOT NULL DEFAULT false,
  is_searchable boolean NOT NULL DEFAULT true,
  options jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(options) = 'array'),
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_type_id, field_key)
);
CREATE INDEX document_metadata_definitions_type_idx
  ON document_metadata_definitions (document_type_id, sort_order);

CREATE TABLE document_tags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_unit_id uuid REFERENCES org_units(id) ON DELETE CASCADE,
  name text NOT NULL,
  normalized_name text NOT NULL,
  color text NOT NULL DEFAULT 'slate',
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (org_unit_id, normalized_name)
);
CREATE TABLE file_document_tags (
  file_id uuid NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  tag_id uuid NOT NULL REFERENCES document_tags(id) ON DELETE CASCADE,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (file_id, tag_id)
);
CREATE INDEX file_document_tags_tag_idx ON file_document_tags (tag_id, file_id);

CREATE TABLE document_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id uuid NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  version_id uuid NOT NULL REFERENCES file_versions(id),
  requested_by uuid NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','approved','rejected','cancelled')),
  current_step integer NOT NULL DEFAULT 1 CHECK (current_step > 0),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  due_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'pending' AND completed_at IS NULL) OR status <> 'pending')
);
CREATE UNIQUE INDEX document_reviews_one_pending_per_file
  ON document_reviews (file_id) WHERE status = 'pending';
CREATE INDEX document_reviews_inbox_idx ON document_reviews (status, due_at, submitted_at DESC);

CREATE TABLE document_review_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  review_id uuid NOT NULL REFERENCES document_reviews(id) ON DELETE CASCADE,
  step_no integer NOT NULL CHECK (step_no > 0),
  reviewer_id uuid NOT NULL REFERENCES users(id),
  decision text NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending','approved','rejected','skipped')),
  comment text,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (review_id, step_no, reviewer_id)
);
CREATE INDEX document_review_steps_reviewer_idx
  ON document_review_steps (reviewer_id, decision, created_at DESC);

CREATE TABLE document_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id uuid NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  review_id uuid REFERENCES document_reviews(id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES users(id),
  body text NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 10000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX document_comments_file_idx ON document_comments (file_id, created_at DESC);

CREATE TABLE document_search_index (
  file_id uuid PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
  version_id uuid REFERENCES file_versions(id) ON DELETE SET NULL,
  extracted_text text NOT NULL DEFAULT '',
  language text,
  extraction_status text NOT NULL DEFAULT 'pending'
    CHECK (extraction_status IN ('pending','processing','ready','unsupported','failed')),
  extraction_error text,
  indexed_at timestamptz,
  search_vector tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce(extracted_text,'')), 'A')
  ) STORED
);
CREATE INDEX document_search_vector_idx ON document_search_index USING gin (search_vector);
CREATE INDEX document_search_status_idx ON document_search_index (extraction_status, indexed_at);

CREATE TABLE document_extraction_jobs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  file_id uuid NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  version_id uuid NOT NULL REFERENCES file_versions(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','processing','completed','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (version_id)
);
CREATE INDEX document_extraction_jobs_queue_idx
  ON document_extraction_jobs (available_at, id)
  WHERE status IN ('queued','processing');

CREATE TABLE saved_searches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  org_unit_id uuid REFERENCES org_units(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  query_spec jsonb NOT NULL CHECK (jsonb_typeof(query_spec) = 'object'),
  is_shared boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, name)
);
CREATE INDEX saved_searches_shared_idx ON saved_searches (is_shared, updated_at DESC);

CREATE TABLE document_workflow_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  review_id uuid NOT NULL REFERENCES document_reviews(id) ON DELETE RESTRICT,
  actor_id uuid REFERENCES users(id),
  action text NOT NULL CHECK (action IN ('submitted','approved','rejected','commented','cancelled','reassigned')),
  from_status text,
  to_status text,
  comment text,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX document_workflow_events_review_idx
  ON document_workflow_events (review_id, occurred_at DESC);

-- Expiry is a derived state; this index supports reminder workers without changing old versions.
CREATE INDEX files_expiry_reminder_idx ON files (valid_until, id)
  WHERE valid_until IS NOT NULL AND document_status IN ('approved','draft') AND status = 'active';


-- Workflow history is evidentiary and must remain append-only.
CREATE FUNCTION document_workflow_events_reject_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'document workflow history is append-only';
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER document_workflow_events_no_update_delete
  BEFORE UPDATE OR DELETE ON document_workflow_events
  FOR EACH ROW EXECUTE FUNCTION document_workflow_events_reject_mutation();

CREATE TRIGGER document_workflow_events_no_truncate
  BEFORE TRUNCATE ON document_workflow_events
  FOR EACH STATEMENT EXECUTE FUNCTION document_workflow_events_reject_mutation();


-- Backfill indexing work for existing clean versions; the queue is idempotent per immutable version.
INSERT INTO document_extraction_jobs(file_id,version_id)
SELECT f.id,v.id FROM file_versions v JOIN files f ON f.id=v.file_id AND f.current_version_id=v.id
WHERE v.scan_state='clean' AND f.status='active'
ON CONFLICT(version_id) DO NOTHING;
DELETE FROM document_extraction_jobs j USING files f WHERE f.id=j.file_id AND f.current_version_id IS DISTINCT FROM j.version_id;


-- Deduplicated, leased reminders for validity deadlines (30, 7 and 1 day lead times).
CREATE TABLE document_expiry_reminders (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  file_id uuid NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  valid_until timestamptz NOT NULL,
  lead_days integer NOT NULL CHECK (lead_days IN (30,7,1)),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','sent','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  UNIQUE(file_id,valid_until,lead_days)
);
CREATE INDEX document_expiry_reminders_queue_idx ON document_expiry_reminders(available_at,id)
  WHERE status IN ('queued','processing');


-- A review is pinned to the exact immutable version submitted. A new current version cancels stale reviews.
CREATE FUNCTION cancel_stale_document_reviews_on_version_change() RETURNS trigger AS $$
DECLARE stale_review record;
BEGIN
  IF NEW.current_version_id IS DISTINCT FROM OLD.current_version_id THEN
    UPDATE files SET document_status='draft',updated_at=now() WHERE id=NEW.id AND document_status IN ('approved','rejected','in_review');
    FOR stale_review IN
      SELECT id FROM document_reviews
      WHERE file_id=NEW.id AND status='pending' AND version_id IS DISTINCT FROM NEW.current_version_id
      FOR UPDATE
    LOOP
      UPDATE document_reviews SET status='cancelled',completed_at=now() WHERE id=stale_review.id;
      UPDATE document_review_steps SET decision='skipped' WHERE review_id=stale_review.id AND decision='pending';
      INSERT INTO document_workflow_events(review_id,actor_id,action,from_status,to_status,comment,occurred_at)
      VALUES(stale_review.id,NULL,'cancelled','pending','cancelled','A newer file version superseded the version under review.',now());
    END LOOP;
  END IF;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER files_cancel_stale_document_reviews
  AFTER UPDATE OF current_version_id ON files
  FOR EACH ROW
  WHEN (OLD.current_version_id IS DISTINCT FROM NEW.current_version_id)
  EXECUTE FUNCTION cancel_stale_document_reviews_on_version_change();


-- Optional AI suggestions are advisory only; they never mutate document metadata automatically.
CREATE TABLE document_ai_suggestions (
  file_id uuid PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
  version_id uuid NOT NULL REFERENCES file_versions(id) ON DELETE CASCADE,
  suggested_type_id uuid NOT NULL REFERENCES document_types(id),
  confidence numeric(4,3) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
  explanation text NOT NULL DEFAULT '',
  model text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX document_ai_suggestions_type_idx ON document_ai_suggestions(suggested_type_id, created_at DESC);
