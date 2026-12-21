-- In-app workflow for requesting and approving scoped file access.
CREATE TABLE access_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id       uuid NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  requester_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  owner_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permissions   text[] NOT NULL CHECK (cardinality(permissions) > 0),
  reason        text NOT NULL CHECK (length(reason) BETWEEN 5 AND 1000),
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','denied','cancelled')),
  decided_by    uuid REFERENCES users(id),
  decided_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX access_requests_owner_pending_idx ON access_requests(owner_id, created_at DESC) WHERE status='pending';
CREATE INDEX access_requests_requester_idx ON access_requests(requester_id, created_at DESC);
CREATE UNIQUE INDEX access_requests_one_pending_per_user_file ON access_requests(file_id, requester_id) WHERE status='pending';
