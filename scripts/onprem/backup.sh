#!/usr/bin/env bash
set -Eeuo pipefail

source "$(dirname "$0")/common.sh"

umask 077
mkdir -p "$FILEHUB_BACKUP_DIR"
chmod 700 "$FILEHUB_BACKUP_DIR"

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
dump="$FILEHUB_BACKUP_DIR/filehub-$timestamp.dump"
metadata="$dump.meta"

new_db_id="$(compose ps -q postgres 2>/dev/null || true)"

if [[ -n "$new_db_id" ]] &&
   [[ "$(docker inspect -f '{{.State.Running}}' "$new_db_id" 2>/dev/null || true)" == "true" ]]; then

  mode="compose"

  compose exec -T postgres sh -eu -c '
    export PGPASSWORD="$(cat /run/secrets/postgres_password)"
    exec pg_dump -U postgres -d filehub -Fc --no-owner --no-acl
  ' > "$dump"

elif container_running filehub-postgres; then

  mode="legacy"

  docker exec -i filehub-postgres sh -eu -c '
    export PGPASSWORD="$(cat /run/secrets/postgres_password)"
    exec pg_dump -U postgres -d filehub -Fc --no-owner --no-acl
  ' > "$dump"

else
  die "No running PostgreSQL container was found."
fi

if [[ ! -s "$dump" ]]; then
  rm -f "$dump"
  die "Backup file is empty."
fi

if [[ "$mode" == "compose" ]]; then
  cat "$dump" | compose exec -T postgres pg_restore --list >/dev/null
else
  cat "$dump" | docker exec -i filehub-postgres pg_restore --list >/dev/null
fi

(
  cd "$FILEHUB_BACKUP_DIR"
  sha256sum "$(basename "$dump")" > "$(basename "$dump").sha256"
)

cat > "$metadata" <<META
created_utc=$timestamp
database=filehub
format=postgres-custom
source_mode=$mode
repository=$(git -C "$REPO_ROOT" rev-parse --short HEAD 2>/dev/null || echo unknown)
META

chmod 600 "$dump" "$dump.sha256" "$metadata"

echo "Backup completed and archive structure verified:"
echo "$dump"
echo "$dump.sha256"
echo "$metadata"
