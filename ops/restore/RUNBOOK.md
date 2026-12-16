# Restore runbook

Every procedure below must be rehearsed once a month on a separate machine. A backup that was never restored is not known to work.

## Order matters
Restore the **database first**, then the files. Blobs are write-once, so a file snapshot taken after the database dump contains every blob the dump refers to.

## 1. A user deleted a file by mistake
1. Look in the trash (`/#/trash`): the file stays there for the retention period (default 30 days) and can be restored by its owner or manager.
2. After a permanent delete: restore the database to a point before the deletion (section 3) **on a spare machine**, find the file row and its `blob_key`, copy the blob from the file snapshot, and upload it again for the user. Do not restore production just for one file.

## 2. Corrupted or missing blob
1. The scan worker reports `integrity_mismatch`, or a download fails with `storage_unavailable` (see the logs).
2. Find the version: `SELECT id, file_id, blob_key, sha256 FROM file_versions WHERE blob_key = '<key>'`.
3. Copy the blob back from `files/latest` (path: `blobs/<first two characters>/<next two>/<key>`) and check `sha256sum` against the stored hash.

## 3. Database lost or damaged
1. Stop the application containers.
2. Create an empty PostgreSQL 16 server, restore the newest base backup, then replay WAL up to the wanted time (`recovery_target_time`), or, without WAL archiving, `pg_restore --clean --if-exists -d <db> <daily dump>`.
3. Start the application: pending migrations are applied automatically.
4. Check: sign in, open a file, run a test upload, look at `/metrics` (`file_open_uploads`, `file_scan_queue`).
5. Uploads that were in progress during the failure are cleaned up by the maintenance loop (expired sessions release their quota).

## 4. File storage lost (SAN failure)
1. Mount a new volume and create the three directories `incoming`, `quarantine`, `blobs` on **one** filesystem.
2. `rsync -a <backup>/files/latest/ <storage>/blobs/`
3. Start the application. Files that were uploaded after the last snapshot are missing: their versions show up as download errors. List them with the query in section 2 and ask the owners to upload them again.

## 5. A whole VM is lost
Rebuild from the repository: `docker compose ... up -d --build`, restore the database (3) and the files (4), restore `.env.prod` and the TLS certificates from the secure copy.
**Keep outside the main system:** `.env.prod` (especially `DOWNLOAD_SECRET`), TLS keys, the backup credentials.

## Monthly restore test (checklist)
- [ ] Restore the newest database dump on a spare machine and start the application against it.
- [ ] Restore the file snapshot and download three random files; compare their SHA-256 with `file_versions.sha256`.
- [ ] Record the time the restore took: this is the real recovery time, to be compared with the organisation's target.
