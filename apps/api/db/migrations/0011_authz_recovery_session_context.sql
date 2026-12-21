-- Security follow-up: explicit deny permissions, self-service recovery tokens and session context.
ALTER TABLE custom_roles
  ADD COLUMN deny_permissions text[] NOT NULL DEFAULT '{}';

ALTER TABLE sessions
  ADD COLUMN ip_address inet,
  ADD COLUMN user_agent text,
  ADD COLUMN device_label text;

CREATE TABLE password_reset_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash char(64) NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  requested_ip inet,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX password_reset_tokens_user_idx ON password_reset_tokens(user_id, created_at DESC);
CREATE INDEX password_reset_tokens_expiry_idx ON password_reset_tokens(expires_at) WHERE consumed_at IS NULL;
