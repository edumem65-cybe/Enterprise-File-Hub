-- Ensure a user can have at most one live reset link, including concurrent requests.
WITH ranked AS (
  SELECT id, row_number() OVER (PARTITION BY user_id ORDER BY created_at DESC, id DESC) AS position
  FROM password_reset_tokens
  WHERE consumed_at IS NULL
)
UPDATE password_reset_tokens AS tokens
SET consumed_at = now()
FROM ranked
WHERE tokens.id = ranked.id AND ranked.position > 1;

CREATE UNIQUE INDEX password_reset_tokens_one_active_per_user_idx
  ON password_reset_tokens(user_id)
  WHERE consumed_at IS NULL;
