#!/usr/bin/env bash
set -Eeuo pipefail

source "$(dirname "$0")/common.sh"

for cmd in docker mountpoint stat awk df; do
  command -v "$cmd" >/dev/null 2>&1 || die "Required command not found: $cmd"
done

docker info >/dev/null 2>&1 || die "Docker daemon is unavailable."

echo "===== STORAGE MOUNTS ====="

for mount in /srv/uploader-db /srv/uploader-files; do
  mountpoint -q "$mount" || die "Expected mounted filesystem: $mount"
  df -h "$mount"
done

echo
echo "===== STORAGE DIRECTORIES ====="

for dir in \
  "$FILEHUB_DB_PATH" \
  "$FILEHUB_STORAGE_PATH" \
  "$FILEHUB_STORAGE_PATH/incoming" \
  "$FILEHUB_STORAGE_PATH/quarantine" \
  "$FILEHUB_STORAGE_PATH/blobs"; do
  [[ -d "$dir" ]] || die "Missing directory: $dir"
  echo "OK: $dir"
done

echo
echo "===== SECRET FILES ====="

for file in \
  "$FILEHUB_POSTGRES_PASSWORD_FILE" \
  /etc/filehub/secrets/filehub_app_password \
  /etc/filehub/secrets/download_secret \
  "$FILEHUB_API_ENV_FILE"; do

  require_file "$file"

  mode="$(stat -c '%a' "$file")"
  (( (8#$mode & 077) == 0 )) || die "Unsafe permissions on $file (mode $mode)"

  echo "OK: $file (mode $mode)"
done

grep -q '^DATABASE_URL=' "$FILEHUB_API_ENV_FILE" ||
  die "DATABASE_URL is missing."

grep -q '^DOWNLOAD_SECRET=' "$FILEHUB_API_ENV_FILE" ||
  die "DOWNLOAD_SECRET is missing."

grep -q '^SCANNER=clamd$' "$FILEHUB_API_ENV_FILE" ||
  die "Production deployment requires SCANNER=clamd."

grep -q '^CLAMD_HOST=clamav$' "$FILEHUB_API_ENV_FILE" ||
  die "CLAMD_HOST must be clamav."

awk -F= '
  $1 == "DOWNLOAD_SECRET" {
    value = substr($0, index($0, "=") + 1)
    found = 1
  }
  END {
    if (!found || length(value) < 32) exit 1
  }
' "$FILEHUB_API_ENV_FILE" || die "DOWNLOAD_SECRET must contain at least 32 bytes."

echo
echo "===== DOCKER VOLUME ====="

docker volume inspect "$FILEHUB_CLAMAV_DB_VOLUME" >/dev/null ||
  die "Missing ClamAV volume: $FILEHUB_CLAMAV_DB_VOLUME"

echo
echo "===== COMPOSE VALIDATION ====="

compose config -q

echo
echo "Preflight completed successfully."
