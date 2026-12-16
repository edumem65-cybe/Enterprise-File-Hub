#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$SCRIPT_DIR/common.sh"

for name in filehub-postgres filehub-api filehub-clamav filehub-web; do
  if container_running "$name"; then
    die "Legacy container $name is running. Back up first, then stop the legacy stack before cutover."
  fi
done

if ! docker volume inspect "$FILEHUB_CLAMAV_DB_VOLUME" >/dev/null 2>&1; then
  docker volume create "$FILEHUB_CLAMAV_DB_VOLUME" >/dev/null
fi

"$SCRIPT_DIR/preflight.sh"

echo "===== BUILD ====="
compose build api web

echo "===== START DATABASE AND SCANNER ====="
compose up -d postgres clamav

wait_healthy() {
  local service="$1"
  local id status

  for _ in $(seq 1 90); do
    id="$(compose ps -q "$service" 2>/dev/null || true)"
    if [[ -n "$id" ]]; then
      status="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" 2>/dev/null || true)"
      [[ "$status" == "healthy" ]] && return 0
      [[ "$status" == "unhealthy" ]] && break
    fi
    sleep 2
  done

  compose logs --tail 80 "$service" || true
  die "Service $service did not become healthy."
}

wait_healthy postgres

echo "===== DATABASE ROLE AND EXTENSION ====="
"$SCRIPT_DIR/setup-db-role.sh"

echo "===== START API AND WEB ====="
compose up -d api web

wait_healthy api
wait_healthy web

compose ps

echo "Deployment completed. Scanner signature readiness must be verified separately."
