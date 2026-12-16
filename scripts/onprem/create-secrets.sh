#!/usr/bin/env bash
set -Eeuo pipefail

if [[ "$EUID" -ne 0 ]]; then
  echo "Run with sudo." >&2
  exit 1
fi

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SECRET_DIR=/etc/filehub/secrets

for f in \
  "$SECRET_DIR/postgres_password" \
  "$SECRET_DIR/filehub_app_password" \
  "$SECRET_DIR/download_secret" \
  /etc/filehub/filehub.env \
  /etc/filehub/compose.env; do
  [[ ! -e "$f" ]] || {
    echo "Refusing to overwrite existing file: $f" >&2
    exit 1
  }
done

command -v openssl >/dev/null || {
  echo "openssl is required." >&2
  exit 1
}

install -d -m 700 /etc/filehub "$SECRET_DIR"

umask 077
openssl rand -hex 32 > "$SECRET_DIR/postgres_password"
openssl rand -hex 32 > "$SECRET_DIR/filehub_app_password"
openssl rand -hex 32 > "$SECRET_DIR/download_secret"
chmod 600 "$SECRET_DIR"/*

install -m 600 \
  "$ROOT/infra/compose/onprem.env.example" \
  /etc/filehub/compose.env

COOKIE_SECURE="${FILEHUB_COOKIE_SECURE:-false}"
TRUST_PROXY="${FILEHUB_TRUST_PROXY:-false}"
ALLOWED_ORIGINS="${FILEHUB_ALLOWED_ORIGINS:-http://127.0.0.1:8088}"

docker run --rm \
  --network none \
  --user 0:0 \
  -v /etc/filehub:/host-config \
  -e COOKIE_SECURE="$COOKIE_SECURE" \
  -e TRUST_PROXY="$TRUST_PROXY" \
  -e ALLOWED_ORIGINS="$ALLOWED_ORIGINS" \
  node:22-bookworm-slim \
  node -e '
const fs = require("node:fs");
const { URL } = require("node:url");

const base = "/host-config";
const read = (name) =>
  fs.readFileSync(`${base}/secrets/${name}`, "utf8").trim();

const db = new URL("postgresql://localhost/filehub");
db.username = "filehub_app";
db.password = read("filehub_app_password");
db.hostname = "filehub-postgres";
db.port = "5432";

const values = [
  "NODE_ENV=production",
  "ROLE=all",
  "STORE=postgres",
  "HOST=0.0.0.0",
  "PORT=8080",
  `DATABASE_URL=${db.toString()}`,
  "STORAGE_ROOT=/srv/uploader-files/filehub-storage",
  `DOWNLOAD_SECRET=${read("download_secret")}`,
  "SCANNER=clamd",
  "CLAMD_HOST=clamav",
  "CLAMD_PORT=3310",
  `COOKIE_SECURE=${process.env.COOKIE_SECURE}`,
  `TRUST_PROXY=${process.env.TRUST_PROXY}`,
  `ALLOWED_ORIGINS=${process.env.ALLOWED_ORIGINS}`,
  "MIGRATIONS_DIR=/app/apps/api/db/migrations",
  ""
].join("\n");

fs.writeFileSync(`${base}/filehub.env`, values, { mode: 0o600 });
fs.chmodSync(`${base}/filehub.env`, 0o600);
console.log("Secrets and API environment created. Secret values were not displayed.");
'

echo "Secret files created with restricted permissions."
