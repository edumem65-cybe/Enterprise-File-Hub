#!/usr/bin/env bash
set -Eeuo pipefail

source "$(dirname "$0")/common.sh"

require_file /etc/filehub/secrets/filehub_app_password

app_password="$(cat /etc/filehub/secrets/filehub_app_password)"

[[ "$app_password" =~ ^[0-9a-fA-F]{64}$ ]] ||
  die "Application password must be a 64-character hexadecimal secret."

if [[ -z "$(compose ps -q postgres 2>/dev/null || true)" ]]; then
  die "PostgreSQL service is not running in the on-prem Compose project."
fi

{
  printf "\\set app_password '%s'\n" "$app_password"

  cat <<'SQL'
SELECT format(
  'CREATE ROLE filehub_app LOGIN PASSWORD %L',
  :'app_password'
)
WHERE NOT EXISTS (
  SELECT 1 FROM pg_roles WHERE rolname = 'filehub_app'
)
\gexec

SELECT format(
  'ALTER ROLE filehub_app WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS',
  :'app_password'
)
\gexec

REVOKE CONNECT ON DATABASE filehub FROM PUBLIC;
GRANT CONNECT ON DATABASE filehub TO filehub_app;

\connect filehub

REVOKE CREATE ON SCHEMA public FROM PUBLIC;

CREATE SCHEMA IF NOT EXISTS app AUTHORIZATION filehub_app;
ALTER SCHEMA app OWNER TO filehub_app;

GRANT USAGE, CREATE ON SCHEMA app TO filehub_app;

ALTER ROLE filehub_app IN DATABASE filehub
  SET search_path = app, public;

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA app;

SELECT format('ALTER EXTENSION pg_trgm SET SCHEMA app')
WHERE EXISTS (
  SELECT 1
  FROM pg_extension e
  JOIN pg_namespace n ON n.oid = e.extnamespace
  WHERE e.extname = 'pg_trgm'
    AND n.nspname <> 'app'
)
\gexec

SELECT
  current_database() AS database,
  current_user AS connected_as,
  (SELECT rolcanlogin FROM pg_roles WHERE rolname = 'filehub_app') AS app_login,
  (SELECT nspname FROM pg_extension e JOIN pg_namespace n
     ON n.oid = e.extnamespace WHERE extname = 'pg_trgm') AS extension_schema;
SQL
} | compose exec -T postgres sh -eu -c '
  export PGPASSWORD="$(cat /run/secrets/postgres_password)"
  exec psql -v ON_ERROR_STOP=1 -U postgres -d postgres
'

echo "Database role and schema initialization completed."
