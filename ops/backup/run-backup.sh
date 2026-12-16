#!/usr/bin/env bash
# Daily backup: database first, then files. Blobs are write-once, so every blob the database dump refers to
# already exists when the file snapshot is taken afterwards. Run from cron or a systemd timer on the backup host.
#
#   PGHOST=... PGUSER=... PGDATABASE=... PGPASSWORD=... STORAGE_ROOT=/mnt/storage BACKUP_DIR=/backups ./run-backup.sh
set -euo pipefail

: "${PGHOST:?set PGHOST}" "${PGUSER:?set PGUSER}" "${PGDATABASE:?set PGDATABASE}" "${STORAGE_ROOT:?set STORAGE_ROOT}"
BACKUP_DIR="${BACKUP_DIR:-/backups}"
KEEP_DAILY="${KEEP_DAILY:-30}"      # days
KEEP_WEEKLY="${KEEP_WEEKLY:-12}"    # weeks
KEEP_MONTHLY="${KEEP_MONTHLY:-12}"  # months
TEXTFILE_DIR="${TEXTFILE_DIR:-}"    # node_exporter textfile directory (enables the BackupStale alert)

umask 077
stamp="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR/db/daily" "$BACKUP_DIR/db/weekly" "$BACKUP_DIR/db/monthly" "$BACKUP_DIR/files"

# ---- 1. database (logical dump; point-in-time recovery comes from WAL archiving, see postgresql-archiving.conf)
dump="$BACKUP_DIR/db/daily/${PGDATABASE}-${stamp}.dump"
pg_dump --format=custom --file="$dump.partial" "$PGDATABASE"
pg_restore --list "$dump.partial" > /dev/null       # a dump that cannot be listed is not a backup
mv "$dump.partial" "$dump"
( cd "$(dirname "$dump")" && sha256sum "$(basename "$dump")" > "$(basename "$dump").sha256" )
[ "$(date +%u)" = "7" ] && cp "$dump" "$dump.sha256" "$BACKUP_DIR/db/weekly/"
[ "$(date +%d)" = "01" ] && cp "$dump" "$dump.sha256" "$BACKUP_DIR/db/monthly/"
find "$BACKUP_DIR/db/daily"   -type f -mtime +"$KEEP_DAILY"              -delete
find "$BACKUP_DIR/db/weekly"  -type f -mtime +"$((KEEP_WEEKLY * 7))"     -delete
find "$BACKUP_DIR/db/monthly" -type f -mtime +"$((KEEP_MONTHLY * 31))"   -delete

# ---- 2. files: snapshot of blobs/ with hard links to the previous snapshot (only new blobs cost space)
snap="$BACKUP_DIR/files/$stamp"
link=()
[ -d "$BACKUP_DIR/files/latest" ] && link=(--link-dest="$BACKUP_DIR/files/latest")
rsync -a "${link[@]}" "$STORAGE_ROOT/blobs/" "$snap.partial/"
mv "$snap.partial" "$snap"
ln -sfn "$snap" "$BACKUP_DIR/files/latest"
# the snapshot must contain everything the source has
src_count="$(find "$STORAGE_ROOT/blobs" -type f | wc -l)"
dst_count="$(find "$snap" -type f | wc -l)"
[ "$dst_count" -ge "$src_count" ] || { echo "file snapshot is incomplete: $dst_count of $src_count" >&2; exit 1; }
# snapshots older than the daily window are removed, but the newest is always kept
find "$BACKUP_DIR/files" -mindepth 1 -maxdepth 1 -type d -mtime +"$KEEP_DAILY" ! -samefile "$BACKUP_DIR/files/latest" -exec rm -rf {} +

if [ -n "$TEXTFILE_DIR" ]; then
  printf '# TYPE file_backup_last_success_timestamp_seconds gauge\nfile_backup_last_success_timestamp_seconds %s\n' "$(date +%s)" > "$TEXTFILE_DIR/file_backup.prom.$$"
  mv "$TEXTFILE_DIR/file_backup.prom.$$" "$TEXTFILE_DIR/file_backup.prom"
fi
echo "backup $stamp finished: database dump and $dst_count blobs"
