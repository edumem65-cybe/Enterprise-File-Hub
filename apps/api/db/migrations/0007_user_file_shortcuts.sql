-- Persist user-specific favorites and recently accessed files.
CREATE TABLE user_file_favorites (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  file_id uuid NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, file_id)
);
CREATE INDEX user_file_favorites_recent_idx ON user_file_favorites(user_id, created_at DESC);
CREATE TABLE user_file_recent (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  file_id uuid NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  last_opened_at timestamptz NOT NULL,
  open_count integer NOT NULL DEFAULT 1 CHECK (open_count > 0),
  PRIMARY KEY (user_id, file_id)
);
CREATE INDEX user_file_recent_order_idx ON user_file_recent(user_id, last_opened_at DESC);
