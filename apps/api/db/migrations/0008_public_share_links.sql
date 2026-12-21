-- Time-limited public links for clean, active file versions. Only token hashes and password hashes are stored.
CREATE TABLE public_share_links (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id      uuid NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  version_id   uuid NOT NULL REFERENCES file_versions(id) ON DELETE CASCADE,
  token_hash   char(64) NOT NULL UNIQUE,
  password_hash text,
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz,
  created_by   uuid NOT NULL REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX public_share_links_file_idx ON public_share_links (file_id, created_at DESC);
CREATE INDEX public_share_links_active_idx ON public_share_links (expires_at) WHERE revoked_at IS NULL;
