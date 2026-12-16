#!/usr/bin/env bash
set -Eeuo pipefail

source "$(dirname "$0")/common.sh"

[[ $# -eq 1 ]] || die "Usage: restore.sh /absolute/path/to/filehub-backup.dump"

backup="$(realpath "$1")"
require_file "$backup"
require_file "$backup.sha256"

(
  cd "$(dirname "$backup")"
  sha256sum -c "$(basename "$backup").sha256"
)

[[ -n "$(compose ps -q postgres 2>/dev/null || true)" ]] ||
  die "On-prem PostgreSQL service is not running."

db_admin() {
  compose exec -T postgres sh -eu -c '
    export PGPASSWORD="$(cat /run/secrets/postgres_password)"
    exec psql -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"
  ' sh "$@"
}

restart_app() {
  compose up -d api web
}

echo
echo "WARNING: This operation replaces the active filehub database."
echo "The existing database will be retained under a timestamped name."
read -r -p "Type RESTORE-FILEHUB to continue: " answer
[[ "$answer" == "RESTORE-FILEHUB" ]] || die "Restore cancelled."

# Preserve the current database before any restore operation.
"$(dirname "$0")/backup.sh"

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
restore_db="filehub_restore_$timestamp"
previous_db="filehub_before_restore_$timestamp"

echo "===== CREATE TEMPORARY DATABASE ====="

db_admin -c "CREATE DATABASE $restore_db OWNER postgres;"
db_admin -c "GRANT CONNECT, CREATE ON DATABASE $restore_db TO filehub_app;"

echo "===== RESTORE ARCHIVE INTO TEMPORARY DATABASE ====="

cat "$backup" | compose exec -T postgres sh -eu -c '
  export PGPASSWORD="$(cat /run/secrets/postgres_password)"
  exec pg_restore --exit-on-error --no-owner --no-acl \
    --role=filehub_app -U postgres -d "$1"
' sh "$restore_db"

echo "===== VALIDATE RESTORED DATABASE ====="

check="$(
  compose exec -T postgres sh -eu -c '
    export PGPASSWORD="$(cat /run/secrets/postgres_password)"
    psql -v ON_ERROR_STOP=1 -At -U postgres -d "$1" -c "
      SELECT
        (SELECT count(*) FROM app.schema_migrations),
        (SELECT count(*) FROM app.users),
        (SELECT count(*) FROM app.org_units);
    "
  ' sh "$restore_db"
)"

[[ "$check" =~ ^[0-9]+\\|[0-9]+\\|[0-9]+$ ]] ||
  die "Temporary database validation failed. Active database has not been changed. Temporary database: $restore_db"

echo "Migrations | Users | Organization units"
echo "$check"

echo
echo "===== STOP APPLICATION ====="

if ! compose stop api web; then
  restart_app || true
  die "Could not stop the application cleanly. Start status has been checked."
fi

echo "===== TERMINATE OLD DATABASE CONNECTIONS ====="

if ! db_admin -c "
  SELECT pg_terminate_backend(pid)
  FROM pg_stat_activity
  WHERE datname = 'filehub' AND pid <> pg_backend_pid();
"; then
  restart_app || true
  die "Could not terminate connections. Active database name was not changed."
fi

echo "===== RENAME ACTIVE DATABASE ====="

if ! db_admin -c "ALTER DATABASE filehub RENAME TO $previous_db;"; then
  restart_app || true
  die "Could not rename the active database. Application restart was attempted."
fi

echo "===== ACTIVATE RESTORED DATABASE ====="

if ! db_admin -c "ALTER DATABASE $restore_db RENAME TO filehub;"; then
  echo "ERROR: New database activation failed. Rolling back database name..."
  if db_admin -c "ALTER DATABASE $previous_db RENAME TO filehub;"; then
    restart_app || true
    die "Cutover failed. Previous database name was restored."
  else
    echo "CRITICAL: Automatic rollback failed."
    echo "Previous database: $previous_db"
    echo "Temporary database: $restore_db"
    echo "Do not delete either database. Manual recovery is required."
    restart_app || true
    exit 1
  fi
fi

echo "===== APPLY DATABASE ROLE SETTINGS ====="

if ! db_admin \
  -c "ALTER ROLE filehub_app IN DATABASE filehub SET search_path = app, public;" \
  -c "REVOKE CONNECT ON DATABASE filehub FROM PUBLIC;" \
  -c "GRANT CONNECT ON DATABASE filehub TO filehub_app;"; then

  echo "ERROR: Database role configuration failed. Rolling back cutover..."

  if db_admin -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'filehub' AND pid <> pg_backend_pid();" &&
     db_admin -c "ALTER DATABASE filehub RENAME TO $restore_db;" &&
     db_admin -c "ALTER DATABASE $previous_db RENAME TO filehub;"; then
    restart_app || true
    die "Role configuration failed. Previous database was restored as filehub."
  else
    echo "CRITICAL: Automatic rollback failed."
    echo "Current database names must be inspected manually."
    echo "Previous database: $previous_db"
    echo "Restored database: $restore_db"
    restart_app || true
    exit 1
  fi
fi

echo "===== START APPLICATION ====="
restart_app

echo "Restore completed."
echo "Previous database retained as: $previous_db"
echo "Verify API health and application data before removing the previous database."
