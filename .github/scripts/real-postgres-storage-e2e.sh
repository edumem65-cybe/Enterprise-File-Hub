#!/usr/bin/env bash
set -euo pipefail

export DATABASE_URL="postgres://postgres:ci@127.0.0.1:5432/filehub"
export DOWNLOAD_SECRET="real-e2e-download-secret-32-bytes-minimum"
export STORAGE_ROOT="/tmp/filehub-real-e2e-storage"
export ALLOWED_ORIGINS="http://127.0.0.1:3000"
export STORE=postgres
export SCANNER=dev
export ALLOW_DEV_SCANNER=true
export HOST=127.0.0.1
export PORT=8080
export NODE_ENV=test

cleanup() {
  if [ -n "${API_PID:-}" ]; then kill "$API_PID" 2>/dev/null || true; wait "$API_PID" 2>/dev/null || true; fi
}
trap cleanup EXIT

npm --prefix apps/api install --no-audit --no-fund
(
  cd apps/api
  node src/cli.ts bootstrap-admin --email e2e-admin@example.test --first Real --last E2E --org 'Head Office' --password 'Real-E2E-Password-2026!'
  node --input-type=module <<'NODE'
import pg from 'pg';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
await pool.query('UPDATE users SET must_change_password = false WHERE email = $1', ['e2e-admin@example.test']);
await pool.end();
NODE
)
mkdir -p "$STORAGE_ROOT"
env STORE="$STORE" SCANNER="$SCANNER" ALLOW_DEV_SCANNER="$ALLOW_DEV_SCANNER" DATABASE_URL="$DATABASE_URL" DOWNLOAD_SECRET="$DOWNLOAD_SECRET" STORAGE_ROOT="$STORAGE_ROOT" ALLOWED_ORIGINS="$ALLOWED_ORIGINS" HOST="$HOST" PORT="$PORT" NODE_ENV="$NODE_ENV" node apps/api/src/main.ts > /tmp/filehub-real-e2e-api.log 2>&1 &
API_PID=$!
for attempt in $(seq 1 60); do
  if curl --fail --silent http://127.0.0.1:8080/health/ready >/dev/null; then break; fi
  if ! kill -0 "$API_PID" 2>/dev/null; then cat /tmp/filehub-real-e2e-api.log; exit 1; fi
  sleep 2
done
curl --fail --silent --show-error http://127.0.0.1:8080/health/ready >/dev/null || { cat /tmp/filehub-real-e2e-api.log; exit 1; }

npm --prefix apps/web install --no-audit --no-fund
(
  cd apps/web
  REAL_E2E=true API_INTERNAL_URL=http://127.0.0.1:8080 npm run test:e2e -- --grep '@real'
)
