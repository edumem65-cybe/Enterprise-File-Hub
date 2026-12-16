#!/usr/bin/env bash
set -Eeuo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run this script with sudo." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

COMPOSE_FILE="${FILEHUB_COMPOSE_FILE:-$REPO_ROOT/infra/compose/docker-compose.onprem.yml}"
ENV_FILE="${FILEHUB_COMPOSE_ENV_FILE:-/etc/filehub/compose.env}"

[[ -r "$ENV_FILE" ]] || {
  echo "Missing or unreadable: $ENV_FILE" >&2
  exit 1
}

[[ -r "$COMPOSE_FILE" ]] || {
  echo "Missing Compose file: $COMPOSE_FILE" >&2
  exit 1
}

# This file must contain non-secret configuration only.
set -a
source "$ENV_FILE"
set +a

FILEHUB_BACKUP_DIR="${FILEHUB_BACKUP_DIR:-/srv/uploader-db/backups}"

compose() {
  docker compose \
    --env-file "$ENV_FILE" \
    -f "$COMPOSE_FILE" \
    "$@"
}

die() {
  echo "ERROR: $*" >&2
  exit 1
}

require_file() {
  [[ -f "$1" && -r "$1" ]] || die "Missing or unreadable file: $1"
}

container_running() {
  local name="$1"
  [[ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null || true)" == "true" ]]
}
