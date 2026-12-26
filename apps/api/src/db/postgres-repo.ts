import { AsyncLocalStorage } from 'node:async_hooks';
import { evaluateReservation } from '../policy/quota.ts';
import type { Usage } from '../policy/quota.ts';
import type { ContentPermission } from '../policy/types.ts';
import type {
  AlertEvent,
  AuditEvent,
  FileRecord,
  FolderRecord,
  Repo,
  ScanJob,
  UploadSessionRecord,
  UserRecord,
  VersionRecord,
  SessionRecord,
  OrgUnitRecord,
  QuotaProfileRecord,
  FolderFull,
  FileListItem,
  TrashItem,
  ShareRecord,
  AuditRow,
  QuarantineItem,
  MetricsSnapshot,
  FileGovernance,
  RetentionPolicyRecord,
  GroupRecord,
  CustomRoleRecord,
  PublicShareLinkRecord,
  AccessRequestRecord,
  DocumentTypeRecord,
  DocumentMetadataDefinitionRecord,
  DocumentTagRecord,
  DocumentReviewRecord,
  DocumentReviewStepRecord,
  DocumentWorkflowEventRecord,
  DocumentCommentRecord,
  DocumentSearchResult,
  SavedSearchRecord,
  DocumentExtractionJobRecord,
  DocumentExpiryReminderRecord,
  DocumentReportRecord,
  DocumentAISuggestionRecord,
} from '../app/ports.ts';
import type { UserScope } from '../policy/access-policy.ts';
import type { UploadState } from '../upload/state-machine.ts';

// Minimal structural types: node-postgres (`pg`) Pool/PoolClient satisfy them, so this module needs no driver import.
export interface SqlResult {
  rows: Record<string, unknown>[];
  rowCount: number | null;
}
export interface SqlRunner {
  query(text: string, params?: unknown[]): Promise<SqlResult>;
}
export interface SqlPool extends SqlRunner {
  connect(): Promise<SqlRunner & { release(): void }>;
}

const big = (v: unknown): bigint => BigInt(v as string | number | bigint);
const ms = (v: unknown): number | null => (v === null || v === undefined ? null : (v as Date).getTime());
const str = (v: unknown): string => v as string;

const USER_SELECT = `
  SELECT u.id, u.role, u.managed_by, u.status, u.email, u.first_name, u.last_name, u.org_unit_id, ou.name AS org_unit,
         u.quota_bytes, u.max_files, u.password_hash, u.must_change_password, u.failed_login_count,
         cr.id AS custom_role_id, cr.name AS custom_role_name, cr.permissions AS custom_permissions, cr.deny_permissions AS custom_deny_permissions,
         u.locked_until, u.account_expires_at
    FROM users u JOIN org_units ou ON ou.id = u.org_unit_id
    LEFT JOIN user_custom_roles ucr ON ucr.user_id = u.id
    LEFT JOIN custom_roles cr ON cr.id = ucr.custom_role_id`;

function toUser(r: Record<string, unknown>): UserRecord {
  return {
    id: str(r.id),
    role: r.role as UserRecord['role'],
    managedBy: (r.managed_by as string | null) ?? null,
    status: r.status as UserRecord['status'],
    email: str(r.email),
    firstName: str(r.first_name),
    lastName: str(r.last_name),
    orgUnit: str(r.org_unit),
    orgUnitId: str(r.org_unit_id),
    customRoleId: (r.custom_role_id as string | null) ?? null,
    customRoleName: (r.custom_role_name as string | null) ?? null,
    customPermissions: (r.custom_permissions as ContentPermission[] | null) ?? [],
    customDenyPermissions: (r.custom_deny_permissions as ContentPermission[] | null) ?? [],
    quotaBytes: r.quota_bytes === null ? null : big(r.quota_bytes),
    maxFiles: r.max_files === null ? null : Number(r.max_files),
    passwordHash: (r.password_hash as string | null) ?? null,
    mustChangePassword: Boolean(r.must_change_password),
    failedLoginCount: Number(r.failed_login_count),
    lockedUntil: ms(r.locked_until),
    accountExpiresAt: ms(r.account_expires_at),
  };
}

const UPLOAD_SELECT = `
  SELECT id, user_id, folder_id, file_id, original_name, expected_size, offset_bytes, state, blob_key,
         finalize_key, version_id, reserved_file, expires_at
    FROM upload_sessions`;

function toUpload(r: Record<string, unknown>): UploadSessionRecord {
  return {
    id: str(r.id),
    userId: str(r.user_id),
    folderId: str(r.folder_id),
    fileId: (r.file_id as string | null) ?? null,
    originalName: str(r.original_name),
    expectedSize: big(r.expected_size),
    offset: big(r.offset_bytes),
    state: r.state as UploadState,
    blobKey: str(r.blob_key),
    finalizeKey: (r.finalize_key as string | null) ?? null,
    versionId: (r.version_id as string | null) ?? null,
    reservedFile: Boolean(r.reserved_file),
    expiresAt: ms(r.expires_at) as number,
  };
}

function toFile(r: Record<string, unknown>): FileRecord {
  return {
    id: str(r.id),
    folderId: str(r.folder_id),
    ownerId: str(r.owner_id),
    name: str(r.display_name),
    status: r.status as FileRecord['status'],
    currentVersionId: (r.current_version_id as string | null) ?? null,
  };
}

function toVersion(r: Record<string, unknown>): VersionRecord {
  return {
    id: str(r.id),
    fileId: str(r.file_id),
    versionNo: Number(r.version_no),
    blobKey: str(r.blob_key),
    sizeBytes: big(r.size_bytes),
    sha256: str(r.sha256),
    scanState: r.scan_state as VersionRecord['scanState'],
    rejectReason: (r.reject_reason as string | null) ?? null,
    createdBy: str(r.created_by),
    detectedMime: (r.detected_mime as string | null) ?? null,
    createdAt: ms(r.created_at) ?? undefined,
    immutableUntil: ms(r.immutable_until),
  };
}

// PostgreSQL adapter for the Repo port (migrations 0001-0004). Transactions use AsyncLocalStorage so every
// call made inside `transaction(fn)` runs on the same connection without passing a client around.
export class PostgresRepo implements Repo {
  private readonly tx = new AsyncLocalStorage<SqlRunner>();
  private readonly pool: SqlPool;

  constructor(pool: SqlPool) {
    this.pool = pool;
  }

  private db(): SqlRunner {
    return this.tx.getStore() ?? this.pool;
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    if (this.tx.getStore() !== undefined) return fn(); // already inside a transaction
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await this.tx.run(client, fn);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  // ---- users
  async getUser(id: string): Promise<UserRecord | undefined> {
    const r = await this.db().query(`${USER_SELECT} WHERE u.id = $1`, [id]);
    return r.rows[0] === undefined ? undefined : toUser(r.rows[0]);
  }

  async findUserByEmail(email: string): Promise<UserRecord | undefined> {
    const r = await this.db().query(`${USER_SELECT} WHERE lower(u.email) = lower($1)`, [email]);
    return r.rows[0] === undefined ? undefined : toUser(r.rows[0]);
  }

  async insertUser(u: UserRecord): Promise<void> {
    const ou = await this.db().query('SELECT id FROM org_units WHERE name = $1 OR id::text = $1 LIMIT 1', [u.orgUnit]);
    if (ou.rows[0] === undefined) throw new Error(`org unit not found: ${u.orgUnit}`);
    // username mirrors the email until an IdP provides its own identifier (ADR-0008)
    await this.db().query(
      `INSERT INTO users (id, username, email, first_name, last_name, org_unit_id, role, managed_by, status, quota_bytes, max_files,
                          password_hash, must_change_password, failed_login_count, locked_until, account_expires_at)
       VALUES ($1,$2,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,
               CASE WHEN $14::bigint IS NULL THEN NULL ELSE to_timestamp($14::bigint / 1000.0) END,
               CASE WHEN $15::bigint IS NULL THEN NULL ELSE to_timestamp($15::bigint / 1000.0) END)`,
      [u.id, u.email, u.firstName, u.lastName, ou.rows[0].id, u.role, u.managedBy, u.status, u.quotaBytes?.toString() ?? null, u.maxFiles,
        u.passwordHash, u.mustChangePassword, u.failedLoginCount, u.lockedUntil, u.accountExpiresAt],
    );
  }

  async updateUser(u: UserRecord): Promise<void> {
    await this.db().query(
      `UPDATE users SET first_name = $2, last_name = $3, email = $4, status = $5, quota_bytes = $6, max_files = $7,
              password_hash = $8, must_change_password = $9, failed_login_count = $10,
              locked_until = CASE WHEN $11::bigint IS NULL THEN NULL ELSE to_timestamp($11::bigint / 1000.0) END,
              account_expires_at = CASE WHEN $12::bigint IS NULL THEN NULL ELSE to_timestamp($12::bigint / 1000.0) END,
              managed_by = $13
        WHERE id = $1`,
      [u.id, u.firstName, u.lastName, u.email, u.status, u.quotaBytes?.toString() ?? null, u.maxFiles, u.passwordHash,
        u.mustChangePassword, u.failedLoginCount, u.lockedUntil, u.accountExpiresAt, u.managedBy],
    );
  }

  // ---- quota (user_usage counters; the conditional UPDATE is the atomic check)
  async getUsage(userId: string): Promise<Usage> {
    const r = await this.db().query('SELECT used_bytes, reserved_bytes, file_count, reserved_files FROM user_usage WHERE user_id = $1', [userId]);
    const row = r.rows[0];
    if (row === undefined) throw new Error('usage row missing');
    return { usedBytes: big(row.used_bytes), reservedBytes: big(row.reserved_bytes), fileCount: Number(row.file_count), reservedFiles: Number(row.reserved_files) };
  }

  async reserveQuota(userId: string, bytes: bigint, files: 0 | 1): Promise<{ ok: true } | { ok: false; reason: 'quota_bytes_exceeded' | 'quota_files_exceeded' }> {
    const r = await this.db().query(
      `UPDATE user_usage uu
          SET reserved_bytes = uu.reserved_bytes + $2::bigint, reserved_files = uu.reserved_files + $3::int, updated_at = now()
         FROM users u
        WHERE uu.user_id = u.id AND u.id = $1
          AND (u.quota_bytes IS NULL OR uu.used_bytes + uu.reserved_bytes + $2::bigint <= u.quota_bytes)
          AND (u.max_files IS NULL OR uu.file_count + uu.reserved_files + $3::int <= u.max_files)`,
      [userId, bytes.toString(), files],
    );
    if (r.rowCount === 1) return { ok: true };
    // Rejected: read the numbers only to say which limit was hit.
    const u = await this.getUser(userId);
    if (u === undefined) throw new Error('user not found');
    const verdict = evaluateReservation(await this.getUsage(userId), { quotaBytes: u.quotaBytes, maxFiles: u.maxFiles }, bytes, files);
    return verdict.ok ? { ok: false, reason: 'quota_bytes_exceeded' } : verdict; // verdict.ok here means we lost a race: still a rejection
  }

  async releaseReservation(userId: string, bytes: bigint, files: 0 | 1): Promise<void> {
    await this.db().query(
      'UPDATE user_usage SET reserved_bytes = reserved_bytes - $2::bigint, reserved_files = reserved_files - $3::int, updated_at = now() WHERE user_id = $1',
      [userId, bytes.toString(), files],
    );
  }

  async commitReservation(userId: string, bytes: bigint, files: 0 | 1): Promise<void> {
    await this.db().query(
      `UPDATE user_usage SET reserved_bytes = reserved_bytes - $2::bigint, used_bytes = used_bytes + $2::bigint,
              reserved_files = reserved_files - $3::int, file_count = file_count + $3::int, updated_at = now()
        WHERE user_id = $1`,
      [userId, bytes.toString(), files],
    );
  }

  // ---- uploads
  async countOpenUploads(userId: string): Promise<number> {
    const r = await this.db().query("SELECT count(*)::int AS n FROM upload_sessions WHERE user_id = $1 AND state IN ('created','uploading','finalizing')", [userId]);
    return Number(r.rows[0]?.n ?? 0);
  }

  async insertUpload(s: UploadSessionRecord): Promise<void> {
    await this.db().query(
      `INSERT INTO upload_sessions (id, tus_upload_id, user_id, folder_id, file_id, original_name, expected_size, offset_bytes, state,
                                    blob_key, finalize_key, version_id, reserved_file, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7::bigint, $8::bigint, $9, $10, $11, $12, $13, to_timestamp($14::bigint / 1000.0))`,
      [s.id, s.id, s.userId, s.folderId, s.fileId, s.originalName, s.expectedSize.toString(), s.offset.toString(), s.state, s.blobKey, s.finalizeKey,
        s.versionId, s.reservedFile, s.expiresAt],
    );
  }

  async getUpload(id: string): Promise<UploadSessionRecord | undefined> {
    const r = await this.db().query(`${UPLOAD_SELECT} WHERE id = $1`, [id]);
    return r.rows[0] === undefined ? undefined : toUpload(r.rows[0]);
  }

  async updateUpload(s: UploadSessionRecord): Promise<void> {
    await this.db().query(
      `UPDATE upload_sessions SET offset_bytes = $2::bigint, state = $3, finalize_key = $4, version_id = $5, updated_at = now() WHERE id = $1`,
      [s.id, s.offset.toString(), s.state, s.finalizeKey, s.versionId],
    );
  }

  async findUploadByVersion(versionId: string): Promise<UploadSessionRecord | undefined> {
    const r = await this.db().query(`${UPLOAD_SELECT} WHERE version_id = $1`, [versionId]);
    return r.rows[0] === undefined ? undefined : toUpload(r.rows[0]);
  }

  // ---- folders, permissions, shares
  async getFolder(id: string): Promise<FolderRecord | undefined> {
    const r = await this.db().query('SELECT id, owner_id FROM folders WHERE id = $1 AND deleted_at IS NULL', [id]);
    const row = r.rows[0];
    return row === undefined ? undefined : { id: str(row.id), ownerId: str(row.owner_id) };
  }

  // ADR-0003: ACL entries of the folder itself, plus inheritable entries of ancestors, stopping at the nearest
  // folder with inherit_acl = false (that folder's own entries still apply, anything above it does not).
  async folderPermissions(userId: string, folderId: string): Promise<ReadonlySet<ContentPermission>> {
    const r = await this.db().query(
      `WITH target AS (SELECT id, path_ids FROM folders WHERE id = $2 AND deleted_at IS NULL),
            chain AS (
              SELECT fo.id, fo.inherit_acl, strpos(t.path_ids, '/' || fo.id::text || '/') AS pos, (fo.id = t.id) AS is_target
                FROM folders fo JOIN target t ON strpos(t.path_ids, '/' || fo.id::text || '/') > 0
            ),
            boundary AS (SELECT COALESCE(MAX(pos) FILTER (WHERE NOT inherit_acl), 0) AS b FROM chain)
       SELECT DISTINCT a.permission
         FROM folder_acl a JOIN chain c ON c.id = a.folder_id CROSS JOIN boundary
        WHERE c.pos >= boundary.b AND (c.is_target OR a.inherit)
          AND ((a.principal_type = 'user' AND a.principal_id = $1)
            OR (a.principal_type = 'group' AND a.principal_id IN (SELECT group_id FROM group_members WHERE user_id = $1)))`,
      [userId, folderId],
    );
    const permissions = new Set(r.rows.map((x) => x.permission as ContentPermission));
    const shared = await this.db().query(
      `SELECT DISTINCT unnest(s.permissions) AS permission FROM shares s
        WHERE s.resource_type='folder' AND s.resource_id=$2 AND s.revoked_at IS NULL
          AND (s.expires_at IS NULL OR s.expires_at>now())
          AND ((s.principal_type='user' AND s.principal_id=$1)
            OR (s.principal_type='group' AND s.principal_id IN (SELECT group_id FROM group_members WHERE user_id=$1)))`,
      [userId, folderId],
    );
    for (const row of shared.rows) permissions.add(row.permission as ContentPermission);
    return permissions;
  }

  // Active (not revoked, not expired) shares on the file or directly on its folder, to the user or one of their groups.
  async sharePermissions(userId: string, fileId: string): Promise<ReadonlySet<ContentPermission>> {
    const r = await this.db().query(
      `SELECT DISTINCT unnest(s.permissions) AS permission
         FROM shares s
        WHERE s.revoked_at IS NULL AND (s.expires_at IS NULL OR s.expires_at > now())
          AND ((s.resource_type = 'file' AND s.resource_id = $2)
            OR (s.resource_type = 'folder' AND s.resource_id = (SELECT folder_id FROM files WHERE id = $2)))
          AND ((s.principal_type = 'user' AND s.principal_id = $1)
            OR (s.principal_type = 'group' AND s.principal_id IN (SELECT group_id FROM group_members WHERE user_id = $1)))`,
      [userId, fileId],
    );
    return new Set(r.rows.map((x) => x.permission as ContentPermission));
  }

  // ---- files and versions
  async insertFile(f: FileRecord): Promise<void> {
    await this.db().query('INSERT INTO files (id, folder_id, owner_id, display_name, status, current_version_id) VALUES ($1,$2,$3,$4,$5,$6)', [
      f.id, f.folderId, f.ownerId, f.name, f.status, f.currentVersionId,
    ]);
  }

  async getFile(id: string): Promise<FileRecord | undefined> {
    const r = await this.db().query('SELECT id, folder_id, owner_id, display_name, status, current_version_id FROM files WHERE id = $1', [id]);
    return r.rows[0] === undefined ? undefined : toFile(r.rows[0]);
  }

  async updateFile(f: FileRecord): Promise<void> {
    await this.db().query('UPDATE files SET folder_id = $2, display_name = $3, status = $4, current_version_id = $5, updated_at = now() WHERE id = $1', [
      f.id, f.folderId, f.name, f.status, f.currentVersionId,
    ]);
  }

  async insertVersion(v: VersionRecord): Promise<void> {
    await this.db().query(
      `INSERT INTO file_versions (id, file_id, version_no, blob_key, size_bytes, sha256, scan_state, reject_reason, created_by, detected_mime)
       VALUES ($1,$2,$3,$4,$5::bigint,$6,$7,$8,$9,$10)`,
      [v.id, v.fileId, v.versionNo, v.blobKey, v.sizeBytes.toString(), v.sha256, v.scanState, v.rejectReason, v.createdBy, v.detectedMime ?? null],
    );
  }

  async getVersion(id: string): Promise<VersionRecord | undefined> {
    const r = await this.db().query(
      'SELECT id, file_id, version_no, blob_key, size_bytes, sha256, scan_state, reject_reason, created_by, detected_mime, created_at, immutable_until FROM file_versions WHERE id = $1',
      [id],
    );
    return r.rows[0] === undefined ? undefined : toVersion(r.rows[0]);
  }

  async updateVersion(v: VersionRecord): Promise<void> {
    await this.db().query('UPDATE file_versions SET scan_state = $2, reject_reason = $3 WHERE id = $1', [v.id, v.scanState, v.rejectReason]);
  }

  async nextVersionNo(fileId: string): Promise<number> {
    const r = await this.db().query('SELECT COALESCE(MAX(version_no), 0) + 1 AS n FROM file_versions WHERE file_id = $1', [fileId]);
    return Number(r.rows[0]?.n ?? 1);
  }

  // ---- audit, alerts, queue
  async audit(e: AuditEvent): Promise<void> {
    await this.db().query(
      `INSERT INTO audit_events (occurred_at, actor_id, action, resource_type, resource_id, outcome, metadata)
       VALUES (to_timestamp($1::bigint / 1000.0), $2, $3, $4, $5, $6, $7::jsonb)`,
      [e.at, e.actorId, e.action, e.resourceType ?? null, e.resourceId ?? null, e.outcome, JSON.stringify(e.metadata ?? {})],
    );
  }

  async alert(a: AlertEvent): Promise<void> {
    await this.db().query('INSERT INTO alerts (kind, file_version_id, owner_id) VALUES ($1,$2,$3)', [a.kind, a.versionId, a.ownerId]);
  }

  async enqueueScan(job: ScanJob): Promise<void> {
    await this.db().query(
      `INSERT INTO scan_jobs(file_version_id,state,attempt,queued_at,updated_at)
       VALUES($1,'queued',$2,now(),now())
       ON CONFLICT(file_version_id) DO UPDATE SET state='queued',attempt=EXCLUDED.attempt,queued_at=now(),started_at=NULL,finished_at=NULL,updated_at=now()`,
      [job.versionId, job.attempt],
    );
    await this.db().query(
      "INSERT INTO outbox (topic, payload, available_at) VALUES ('scan', $1::jsonb, now() + make_interval(secs => $2::double precision / 1000))",
      [JSON.stringify({ versionId: job.versionId, attempt: job.attempt }), job.delayMs],
    );
  }

  // ---- sessions
  async createSession(s: SessionRecord): Promise<void> {
    await this.db().query(
      `INSERT INTO sessions (id,user_id,token_hash,csrf_secret,created_at,last_seen_at,expires_at,revoked_at,ip,user_agent,device_label)
       VALUES ($1,$2,$3,$4,to_timestamp($5::bigint/1000.0),to_timestamp($6::bigint/1000.0),to_timestamp($7::bigint/1000.0),
               CASE WHEN $8::bigint IS NULL THEN NULL ELSE to_timestamp($8::bigint/1000.0) END,$9,$10,$11)`,
      [s.id,s.userId,s.tokenHash,s.csrfSecret,s.createdAt,s.lastSeenAt,s.expiresAt,s.revokedAt,s.ipAddress ?? null,s.userAgent ?? null,s.deviceLabel ?? null],
    );
  }
  async getSessionByTokenHash(hash: string): Promise<SessionRecord | undefined> {
    const r=await this.db().query('SELECT * FROM sessions WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now()', [hash]);
    const x=r.rows[0]; if(!x) return undefined;
    return {id:str(x.id),userId:str(x.user_id),tokenHash:str(x.token_hash),csrfSecret:str(x.csrf_secret),
      createdAt:ms(x.created_at) as number,lastSeenAt:ms(x.last_seen_at) as number,expiresAt:ms(x.expires_at) as number,revokedAt:ms(x.revoked_at),ipAddress:(x.ip as string|null)??null,userAgent:(x.user_agent as string|null)??null,deviceLabel:(x.device_label as string|null)??null};
  }
  async getSession(id:string):Promise<SessionRecord|undefined>{
    const r=await this.db().query('SELECT * FROM sessions WHERE id=$1',[id]);const x=r.rows[0];if(!x)return undefined;
    return {id:str(x.id),userId:str(x.user_id),tokenHash:str(x.token_hash),csrfSecret:str(x.csrf_secret),
      createdAt:ms(x.created_at) as number,lastSeenAt:ms(x.last_seen_at) as number,expiresAt:ms(x.expires_at) as number,revokedAt:ms(x.revoked_at),ipAddress:(x.ip as string|null)??null,userAgent:(x.user_agent as string|null)??null,deviceLabel:(x.device_label as string|null)??null};
  }
  async listSessions(userId:string):Promise<SessionRecord[]>{
    const r=await this.db().query('SELECT * FROM sessions WHERE user_id=$1 ORDER BY created_at DESC',[userId]);
    return r.rows.map(x=>({id:str(x.id),userId:str(x.user_id),tokenHash:str(x.token_hash),csrfSecret:str(x.csrf_secret),
      createdAt:ms(x.created_at) as number,lastSeenAt:ms(x.last_seen_at) as number,expiresAt:ms(x.expires_at) as number,revokedAt:ms(x.revoked_at),ipAddress:(x.ip as string|null)??null,userAgent:(x.user_agent as string|null)??null,deviceLabel:(x.device_label as string|null)??null}));
  }
  async insertPasswordResetToken(token: import('../app/ports.ts').PasswordResetRecord): Promise<void> {
    await this.transaction(async () => {
      // Serialize concurrent reset requests for one account before rotating its active token.
      await this.db().query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [token.userId]);
      await this.db().query("UPDATE password_reset_tokens SET consumed_at=now() WHERE user_id=$1 AND consumed_at IS NULL", [token.userId]);
      await this.db().query(`INSERT INTO password_reset_tokens(id,user_id,token_hash,expires_at,consumed_at,requested_ip,created_at)
        VALUES($1,$2,$3,to_timestamp($4::bigint/1000.0),NULL,$5,to_timestamp($6::bigint/1000.0))`,
        [token.id,token.userId,token.tokenHash,token.expiresAt,token.requestedIp,token.createdAt]);
    });
  }
  async getPasswordResetToken(tokenHash: string, now: number): Promise<import('../app/ports.ts').PasswordResetRecord | undefined> {
    const r=await this.db().query('SELECT id,user_id,token_hash,expires_at,consumed_at,requested_ip,created_at FROM password_reset_tokens WHERE token_hash=$1 AND consumed_at IS NULL AND expires_at>to_timestamp($2::bigint/1000.0)',[tokenHash,now]);
    const x=r.rows[0]; if(!x)return undefined;
    return {id:str(x.id),userId:str(x.user_id),tokenHash:str(x.token_hash),expiresAt:ms(x.expires_at) as number,consumedAt:ms(x.consumed_at),requestedIp:(x.requested_ip as string|null)??null,createdAt:ms(x.created_at) as number};
  }
  async consumePasswordResetToken(tokenHash: string, now: number): Promise<string | undefined> {
    const r=await this.db().query(`UPDATE password_reset_tokens SET consumed_at=to_timestamp($2::bigint/1000.0)
      WHERE token_hash=$1 AND consumed_at IS NULL AND expires_at>to_timestamp($2::bigint/1000.0) RETURNING user_id`,[tokenHash,now]);
    return r.rows[0] ? str(r.rows[0].user_id) : undefined;
  }
  async touchSession(id:string,at:number):Promise<void>{
    await this.db().query('UPDATE sessions SET last_seen_at=to_timestamp($2::bigint/1000.0) WHERE id=$1 AND revoked_at IS NULL',[id,at]);
  }
  async revokeSession(id:string,at:number):Promise<void>{
    await this.db().query('UPDATE sessions SET revoked_at=to_timestamp($2::bigint/1000.0) WHERE id=$1 AND revoked_at IS NULL',[id,at]);
  }
  async revokeUserSessions(userId:string,exceptSessionId:string|null,at:number):Promise<void>{
    await this.db().query('UPDATE sessions SET revoked_at=to_timestamp($3::bigint/1000.0) WHERE user_id=$1 AND revoked_at IS NULL AND ($2::uuid IS NULL OR id<>$2)',[userId,exceptSessionId,at]);
  }

  // ---- users, organisation and quota profiles
  async listUsers(scope:UserScope,q:string|undefined,limit:number,offset:number):Promise<UserRecord[]>{
    const where:string[]=[]; const p:unknown[]=[];
    if(scope.kind==='none') return [];
    if(scope.kind==='self'){p.push(scope.userId);where.push(`u.id=$${p.length}`);}
    if(scope.kind==='managed_by'){p.push(scope.managerId);where.push(`(u.id=$${p.length} OR u.managed_by=$${p.length})`);}
    if(q?.trim()){p.push(`%${q.trim()}%`);where.push(`(u.email ILIKE $${p.length} OR u.first_name ILIKE $${p.length} OR u.last_name ILIKE $${p.length})`);}
    p.push(limit);const lim=p.length;p.push(offset);const off=p.length;
    const sql=`${USER_SELECT} ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY u.created_at DESC LIMIT $${lim} OFFSET $${off}`;
    const r=await this.db().query(sql,p);return r.rows.map(toUser);
  }
  async listManagedUserIds(managerId:string):Promise<string[]>{
    const r=await this.db().query('SELECT id FROM users WHERE managed_by=$1 ORDER BY id',[managerId]);return r.rows.map(x=>str(x.id));
  }
  async listCustomRoles(orgUnitId:string):Promise<CustomRoleRecord[]>{
    const r=await this.db().query('SELECT id,name,org_unit_id,base_role,permissions,deny_permissions FROM custom_roles WHERE org_unit_id=$1 ORDER BY name',[orgUnitId]);
    return r.rows.map(x=>({id:str(x.id),name:str(x.name),orgUnitId:str(x.org_unit_id),baseRole:x.base_role as CustomRoleRecord['baseRole'],permissions:x.permissions as ContentPermission[],denyPermissions:(x.deny_permissions as ContentPermission[]|null)??[]}));
  }
  async insertCustomRole(role:CustomRoleRecord,createdBy:string):Promise<void>{
    await this.db().query('INSERT INTO custom_roles(id,org_unit_id,name,base_role,permissions,deny_permissions,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)',[role.id,role.orgUnitId,role.name,role.baseRole,role.permissions,role.denyPermissions ?? [],createdBy]);
  }
  async assignCustomRole(userId:string,roleId:string|null,assignedBy:string):Promise<void>{
    if(roleId===null){await this.db().query('DELETE FROM user_custom_roles WHERE user_id=$1',[userId]);return;}
    await this.db().query(`INSERT INTO user_custom_roles(user_id,custom_role_id,assigned_by) VALUES($1,$2,$3)
      ON CONFLICT(user_id) DO UPDATE SET custom_role_id=EXCLUDED.custom_role_id,assigned_by=EXCLUDED.assigned_by,assigned_at=now()`,[userId,roleId,assignedBy]);
  }
  async listGroups(orgUnitId:string):Promise<GroupRecord[]>{
    const r=await this.db().query("SELECT g.id,g.name,ou.name AS org_unit,g.org_unit_id FROM groups g JOIN org_units ou ON ou.id=g.org_unit_id WHERE g.org_unit_id=$1 AND g.source='local' ORDER BY g.name",[orgUnitId]);
    return r.rows.map(x=>({id:str(x.id),name:str(x.name),orgUnit:str(x.org_unit),orgUnitId:str(x.org_unit_id)}));
  }
  async insertGroup(group:GroupRecord):Promise<void>{
    if (!group.orgUnitId) throw new Error('group organization unit id is required');
    await this.db().query("INSERT INTO groups(id,org_unit_id,name,source) VALUES($1,$2,$3,'local')",[group.id,group.orgUnitId,group.name]);
  }
  async listGroupMemberIds(groupId:string):Promise<string[]>{
    const r=await this.db().query('SELECT user_id FROM group_members WHERE group_id=$1 ORDER BY user_id',[groupId]);return r.rows.map(x=>str(x.user_id));
  }
  async setGroupMembers(groupId:string,userIds:string[]):Promise<void>{
    await this.transaction(async()=>{
      await this.db().query('DELETE FROM group_members WHERE group_id=$1',[groupId]);
      for(const id of [...new Set(userIds)]) await this.db().query('INSERT INTO group_members(group_id,user_id) VALUES($1,$2)',[groupId,id]);
    });
  }
  async listOrgUnits():Promise<OrgUnitRecord[]>{
    const r=await this.db().query('SELECT id,name,parent_id FROM org_units WHERE status=\'active\' ORDER BY name');return r.rows.map(x=>({id:str(x.id),name:str(x.name),parentId:(x.parent_id as string|null)??null}));
  }
  async insertOrgUnit(o:OrgUnitRecord):Promise<void>{
    await this.db().query(`INSERT INTO org_units(id,parent_id,name,path_ids) VALUES($1,$2,$3,COALESCE((SELECT path_ids FROM org_units WHERE id=$2),'/') || $1::text || '/')`,[o.id,o.parentId??null,o.name]);
  }
  async listQuotaProfiles():Promise<QuotaProfileRecord[]>{
    const r=await this.db().query('SELECT name,quota_bytes,max_files FROM quota_profiles ORDER BY name');
    return r.rows.map(x=>({name:str(x.name),quotaBytes:big(x.quota_bytes),maxFiles:Number(x.max_files)}));
  }
  async upsertQuotaProfile(p:QuotaProfileRecord):Promise<void>{
    await this.db().query(`INSERT INTO quota_profiles(name,quota_bytes,max_files) VALUES($1,$2::bigint,$3)
      ON CONFLICT(name) DO UPDATE SET quota_bytes=EXCLUDED.quota_bytes,max_files=EXCLUDED.max_files`,[p.name,p.quotaBytes.toString(),p.maxFiles]);
  }

  // ---- folders
  async insertFolder(f:{id:string;parentId:string|null;ownerId:string;name:string}):Promise<void>{
    const owner=await this.db().query('SELECT org_unit_id FROM users WHERE id=$1',[f.ownerId]);
    if(!owner.rows[0]) throw new Error('folder owner not found');
    let pathIds=`/${f.id}/`;
    if(f.parentId!==null){
      const parent=await this.db().query('SELECT path_ids,owner_id FROM folders WHERE id=$1 AND deleted_at IS NULL',[f.parentId]);
      if(!parent.rows[0]||str(parent.rows[0].owner_id)!==f.ownerId) throw new Error('invalid parent folder');
      pathIds=`${str(parent.rows[0].path_ids)}${f.id}/`;
    }
    await this.db().query('INSERT INTO folders(id,parent_id,org_unit_id,owner_id,name,path_ids) VALUES($1,$2,$3,$4,$5,$6)',
      [f.id,f.parentId,owner.rows[0].org_unit_id,f.ownerId,f.name,pathIds]);
  }
  async getFolderFull(id:string):Promise<FolderFull|undefined>{
    const r=await this.db().query('SELECT id,parent_id,owner_id,name,path_ids FROM folders WHERE id=$1 AND deleted_at IS NULL',[id]);
    const x=r.rows[0];return x?{id:str(x.id),parentId:(x.parent_id as string|null)??null,ownerId:str(x.owner_id),name:str(x.name),pathIds:str(x.path_ids)}:undefined;
  }
  async listChildFolders(parentId:string|null,ownerId:string):Promise<FolderFull[]>{
    const r=await this.db().query('SELECT id,parent_id,owner_id,name,path_ids FROM folders WHERE parent_id IS NOT DISTINCT FROM $1::uuid AND owner_id=$2 AND deleted_at IS NULL ORDER BY lower(name)',[parentId,ownerId]);
    return r.rows.map(x=>({id:str(x.id),parentId:(x.parent_id as string|null)??null,ownerId:str(x.owner_id),name:str(x.name),pathIds:str(x.path_ids)}));
  }
  async renameFolder(id:string,name:string):Promise<void>{
    await this.db().query('UPDATE folders SET name=$2 WHERE id=$1 AND deleted_at IS NULL',[id,name]);
  }
  async moveFolder(id:string,newParentId:string|null):Promise<void>{
    await this.transaction(async()=>{
      const f=await this.getFolderFull(id);if(!f)throw new Error('folder not found');
      let newPath=`/${id}/`;
      if(newParentId!==null){const p=await this.getFolderFull(newParentId);if(!p||p.ownerId!==f.ownerId||p.pathIds.startsWith(f.pathIds))throw new Error('invalid folder parent');newPath=`${p.pathIds}${id}/`;}
      await this.db().query('UPDATE folders SET parent_id=$2,path_ids=$3 WHERE id=$1',[id,newParentId,newPath]);
      await this.db().query(`UPDATE folders child SET path_ids=$2 || substring(child.path_ids from length($3)+1)
        WHERE child.id<>$1 AND child.path_ids LIKE $3 || '%'`,[id,newPath,f.pathIds]);
    });
  }
  async countFolderContents(id:string):Promise<number>{
    const r=await this.db().query(`SELECT
      (SELECT count(*) FROM folders WHERE parent_id=$1 AND deleted_at IS NULL)+
      (SELECT count(*) FROM files WHERE folder_id=$1 AND status IN ('pending','active','trashed')) AS n`,[id]);return Number(r.rows[0]?.n??0);
  }
  async deleteFolder(id:string):Promise<void>{
    await this.db().query('UPDATE folders SET deleted_at=now() WHERE id=$1 AND deleted_at IS NULL',[id]);
  }

  // ---- files, versions and trash
  async setFavorite(userId:string,fileId:string,enabled:boolean,at:number):Promise<void>{
    if(enabled) await this.db().query('INSERT INTO user_file_favorites(user_id,file_id,created_at) VALUES($1,$2,to_timestamp($3::bigint/1000.0)) ON CONFLICT(user_id,file_id) DO NOTHING',[userId,fileId,at]);
    else await this.db().query('DELETE FROM user_file_favorites WHERE user_id=$1 AND file_id=$2',[userId,fileId]);
  }
  async listFavorites(userId:string):Promise<FileListItem[]>{
    const r=await this.db().query(`SELECT f.id,f.display_name,f.owner_id,f.folder_id,f.status,f.current_version_id,v.size_bytes,v.scan_state,
      (SELECT count(*)::int FROM file_versions vv WHERE vv.file_id=f.id) AS version_count,f.updated_at
      FROM user_file_favorites fav JOIN files f ON f.id=fav.file_id AND f.status='active'
      LEFT JOIN file_versions v ON v.id=f.current_version_id WHERE fav.user_id=$1 ORDER BY fav.created_at DESC`,[userId]);
    return r.rows.map(x=>({id:str(x.id),name:str(x.display_name),ownerId:str(x.owner_id),folderId:str(x.folder_id),status:x.status as FileListItem['status'],currentVersionId:(x.current_version_id as string|null)??null,sizeBytes:x.size_bytes==null?null:big(x.size_bytes),scanState:(x.scan_state as FileListItem['scanState'])??null,versionCount:Number(x.version_count),updatedAt:ms(x.updated_at) as number}));
  }
  async recordRecent(userId:string,fileId:string,at:number):Promise<void>{
    await this.db().query(`INSERT INTO user_file_recent(user_id,file_id,last_opened_at,open_count) VALUES($1,$2,to_timestamp($3::bigint/1000.0),1)
      ON CONFLICT(user_id,file_id) DO UPDATE SET last_opened_at=EXCLUDED.last_opened_at,open_count=user_file_recent.open_count+1`,[userId,fileId,at]);
  }
  async listRecent(userId:string,limit:number):Promise<FileListItem[]>{
    const r=await this.db().query(`SELECT f.id,f.display_name,f.owner_id,f.folder_id,f.status,f.current_version_id,v.size_bytes,v.scan_state,
      (SELECT count(*)::int FROM file_versions vv WHERE vv.file_id=f.id) AS version_count,f.updated_at
      FROM user_file_recent rec JOIN files f ON f.id=rec.file_id AND f.status='active'
      LEFT JOIN file_versions v ON v.id=f.current_version_id WHERE rec.user_id=$1 ORDER BY rec.last_opened_at DESC LIMIT $2`,[userId,limit]);
    return r.rows.map(x=>({id:str(x.id),name:str(x.display_name),ownerId:str(x.owner_id),folderId:str(x.folder_id),status:x.status as FileListItem['status'],currentVersionId:(x.current_version_id as string|null)??null,sizeBytes:x.size_bytes==null?null:big(x.size_bytes),scanState:(x.scan_state as FileListItem['scanState'])??null,versionCount:Number(x.version_count),updatedAt:ms(x.updated_at) as number}));
  }
  async listFiles(folderId:string):Promise<FileListItem[]>{
    const r=await this.db().query(`SELECT f.id,f.display_name,f.owner_id,f.folder_id,f.status,f.current_version_id,
      v.size_bytes,v.scan_state,(SELECT count(*)::int FROM file_versions vv WHERE vv.file_id=f.id) AS version_count,f.updated_at
      FROM files f LEFT JOIN file_versions v ON v.id=f.current_version_id
      WHERE f.folder_id=$1 AND f.status='active' ORDER BY lower(f.display_name)`,[folderId]);
    return r.rows.map(x=>({id:str(x.id),name:str(x.display_name),ownerId:str(x.owner_id),folderId:str(x.folder_id),status:x.status as FileListItem['status'],
      currentVersionId:(x.current_version_id as string|null)??null,sizeBytes:x.size_bytes==null?null:big(x.size_bytes),
      scanState:(x.scan_state as FileListItem['scanState'])??null,versionCount:Number(x.version_count),updatedAt:ms(x.updated_at) as number}));
  }
  async listSharedFolders(userId:string):Promise<FolderFull[]>{
    const r=await this.db().query(`SELECT f.id,f.parent_id,f.owner_id,f.name,f.path_ids
      FROM shares s JOIN folders f ON f.id=s.resource_id AND f.deleted_at IS NULL
      WHERE s.resource_type='folder' AND ((s.principal_type='user' AND s.principal_id=$1) OR (s.principal_type='group' AND s.principal_id IN (SELECT group_id FROM group_members WHERE user_id=$1)))
        AND s.revoked_at IS NULL AND (s.expires_at IS NULL OR s.expires_at>now())
        AND (s.permissions @> ARRAY['VIEW']::text[] OR s.permissions @> ARRAY['UPLOAD']::text[])
      GROUP BY f.id,f.parent_id,f.owner_id,f.name,f.path_ids
      ORDER BY lower(f.name)`,[userId]);
    return r.rows.map(x=>({id:str(x.id),parentId:(x.parent_id as string|null)??null,ownerId:str(x.owner_id),name:str(x.name),pathIds:str(x.path_ids)}));
  }
  async listSharedFiles(userId:string):Promise<FileListItem[]>{
    const r=await this.db().query(`SELECT DISTINCT f.id,f.display_name,f.owner_id,f.folder_id,f.status,f.current_version_id,v.size_bytes,v.scan_state,
      (SELECT count(*)::int FROM file_versions vv WHERE vv.file_id=f.id) AS version_count,f.updated_at
      FROM shares s JOIN files f ON f.status='active' AND ((s.resource_type='file' AND s.resource_id=f.id) OR (s.resource_type='folder' AND s.resource_id=f.folder_id))
      LEFT JOIN file_versions v ON v.id=f.current_version_id
      WHERE ((s.principal_type='user' AND s.principal_id=$1) OR (s.principal_type='group' AND s.principal_id IN (SELECT group_id FROM group_members WHERE user_id=$1))) AND s.revoked_at IS NULL AND (s.expires_at IS NULL OR s.expires_at>now()) AND s.permissions @> ARRAY['VIEW']::text[]
      ORDER BY f.updated_at DESC`,[userId]);
    return r.rows.map(x=>({id:str(x.id),name:str(x.display_name),ownerId:str(x.owner_id),folderId:str(x.folder_id),status:x.status as FileListItem['status'],currentVersionId:(x.current_version_id as string|null)??null,sizeBytes:x.size_bytes==null?null:big(x.size_bytes),scanState:(x.scan_state as FileListItem['scanState'])??null,versionCount:Number(x.version_count),updatedAt:ms(x.updated_at) as number}));
  }
  async searchFiles(ownerIds:string[]|null,q:string,limit:number):Promise<FileListItem[]>{
    const r=await this.db().query(`SELECT f.id,f.display_name,f.owner_id,f.folder_id,f.status,f.current_version_id,v.size_bytes,v.scan_state,
      (SELECT count(*)::int FROM file_versions vv WHERE vv.file_id=f.id) AS version_count,f.updated_at
      FROM files f LEFT JOIN file_versions v ON v.id=f.current_version_id
      WHERE f.status='active' AND f.display_name ILIKE $1 AND ($2::uuid[] IS NULL OR f.owner_id=ANY($2::uuid[]))
      ORDER BY f.updated_at DESC LIMIT $3`,[`%${q}%`,ownerIds,limit]);
    return r.rows.map(x=>({id:str(x.id),name:str(x.display_name),ownerId:str(x.owner_id),folderId:str(x.folder_id),status:x.status as FileListItem['status'],
      currentVersionId:(x.current_version_id as string|null)??null,sizeBytes:x.size_bytes==null?null:big(x.size_bytes),
      scanState:(x.scan_state as FileListItem['scanState'])??null,versionCount:Number(x.version_count),updatedAt:ms(x.updated_at) as number}));
  }
  async listVersions(fileId:string):Promise<VersionRecord[]>{
    const r=await this.db().query('SELECT id,file_id,version_no,blob_key,size_bytes,sha256,scan_state,reject_reason,created_by,detected_mime,created_at,immutable_until FROM file_versions WHERE file_id=$1 ORDER BY version_no DESC',[fileId]);return r.rows.map(toVersion);
  }
  async trashFile(id:string,at:number):Promise<void>{
    await this.db().query(`UPDATE files SET status='trashed',deleted_at=to_timestamp($2::bigint/1000.0),updated_at=now() WHERE id=$1 AND status='active'`,[id,at]);
  }
  async restoreFile(id:string):Promise<void>{
    await this.db().query(`UPDATE files SET status='active',deleted_at=NULL,updated_at=now() WHERE id=$1 AND status='trashed'`,[id]);
  }
  async listTrash(ownerIds:string[]|null):Promise<TrashItem[]>{
    const r=await this.db().query(`SELECT f.id,f.display_name,f.owner_id,f.deleted_at,COALESCE(sum(v.size_bytes),0)::bigint AS size_bytes
      FROM files f LEFT JOIN file_versions v ON v.file_id=f.id
      WHERE f.status='trashed' AND ($1::uuid[] IS NULL OR f.owner_id=ANY($1::uuid[]))
      GROUP BY f.id ORDER BY f.deleted_at DESC`,[ownerIds]);
    return r.rows.map(x=>({fileId:str(x.id),name:str(x.display_name),ownerId:str(x.owner_id),trashedAt:ms(x.deleted_at) as number,sizeBytes:big(x.size_bytes)}));
  }
  async getTrashItem(id:string):Promise<TrashItem|undefined>{
    const r=await this.db().query(`SELECT f.id,f.display_name,f.owner_id,f.deleted_at,COALESCE(sum(v.size_bytes),0)::bigint AS size_bytes
      FROM files f LEFT JOIN file_versions v ON v.file_id=f.id
      WHERE f.id=$1 AND f.status='trashed' GROUP BY f.id`,[id]);
    const x=r.rows[0];return x?{fileId:str(x.id),name:str(x.display_name),ownerId:str(x.owner_id),trashedAt:ms(x.deleted_at) as number,sizeBytes:big(x.size_bytes)}:undefined;
  }
  async purgeFile(id:string,allowAdminOnly=false):Promise<{blobKeys:string[]}>{
    return this.transaction(async()=>{
      const f=await this.db().query('SELECT owner_id,status,legal_hold,retention_policy_id FROM files WHERE id=$1 FOR UPDATE',[id]);
      if(!f.rows[0])return {blobKeys:[]};
      if(Boolean(f.rows[0].legal_hold))throw new Error('legal hold prevents purge');
      const policy=await this.db().query('SELECT permanent_delete_admin_only FROM retention_policies WHERE id=$1',[f.rows[0].retention_policy_id]);
      if(policy.rows[0]&&Boolean(policy.rows[0].permanent_delete_admin_only)&&!allowAdminOnly)throw new Error('retention policy requires admin purge');
      const versions=await this.db().query('SELECT id,blob_key,size_bytes,scan_state FROM file_versions WHERE file_id=$1 FOR UPDATE',[id]);
      const cleanVersions=versions.rows.filter(x=>x.scan_state==='clean');
      const total=cleanVersions.reduce((a,x)=>a+big(x.size_bytes),0n);
      const owner=str(f.rows[0].owner_id);
      await this.db().query('UPDATE user_usage SET used_bytes=GREATEST(0,used_bytes-$2::bigint),file_count=GREATEST(0,file_count-$3::int),updated_at=now() WHERE user_id=$1',[owner,total.toString(),cleanVersions.length>0?1:0]);
      await this.db().query("UPDATE outbox SET processed_at=now(),locked_until=NULL WHERE topic='scan' AND payload->>'versionId' IN (SELECT id::text FROM file_versions WHERE file_id=$1)",[id]);
      await this.db().query('DELETE FROM alerts WHERE file_version_id IN (SELECT id FROM file_versions WHERE file_id=$1)',[id]);
      await this.db().query('UPDATE files SET current_version_id=NULL WHERE id=$1',[id]);
      await this.db().query('DELETE FROM scan_jobs WHERE file_version_id IN (SELECT id FROM file_versions WHERE file_id=$1)',[id]);
      await this.db().query('DELETE FROM file_versions WHERE file_id=$1',[id]);
      await this.db().query('DELETE FROM files WHERE id=$1',[id]);
      return {blobKeys:versions.rows.map(x=>str(x.blob_key))};
    });
  }
  async listPurgeableTrash(now:number,limit:number):Promise<string[]>{
    const r=await this.db().query(`SELECT f.id FROM files f LEFT JOIN retention_policies rp ON rp.id=f.retention_policy_id
      WHERE f.status='trashed' AND f.deleted_at<=to_timestamp($1::bigint/1000.0)-(COALESCE(rp.trash_days,30)*interval '1 day') AND NOT f.legal_hold
        AND NOT COALESCE(rp.permanent_delete_admin_only,false)
        AND NOT EXISTS(SELECT 1 FROM file_versions v WHERE v.file_id=f.id AND v.immutable_until>now())
      ORDER BY f.deleted_at LIMIT $2`,[now,limit]);return r.rows.map(x=>str(x.id));
  }

  // ---- shares
  async insertShare(s:ShareRecord):Promise<void>{
    await this.db().query(`INSERT INTO shares(id,resource_type,resource_id,principal_type,principal_id,permissions,expires_at,revoked_at,created_by,created_at)
      VALUES($1,$2,$3,$4,$5,$6,CASE WHEN $7::bigint IS NULL THEN NULL ELSE to_timestamp($7::bigint/1000.0) END,
      CASE WHEN $8::bigint IS NULL THEN NULL ELSE to_timestamp($8::bigint/1000.0) END,$9,to_timestamp($10::bigint/1000.0))`,
      [s.id,s.resourceType,s.resourceId,s.principalType??'user',s.principalId,s.permissions,s.expiresAt,s.revokedAt,s.createdBy,s.createdAt]);
  }
  async getShare(id:string):Promise<ShareRecord|undefined>{
    const r=await this.db().query(`SELECT * FROM shares WHERE id=$1`,[id]);const x=r.rows[0];if(!x)return undefined;
    return {id:str(x.id),resourceType:x.resource_type as ShareRecord['resourceType'],resourceId:str(x.resource_id),principalId:str(x.principal_id),principalType:x.principal_type as ShareRecord['principalType'],
      permissions:x.permissions as ContentPermission[],expiresAt:ms(x.expires_at),revokedAt:ms(x.revoked_at),createdBy:str(x.created_by),createdAt:ms(x.created_at) as number};
  }
  async listShares(resourceType:'file'|'folder',resourceId:string):Promise<ShareRecord[]>{
    const r=await this.db().query(`SELECT * FROM shares WHERE resource_type=$1 AND resource_id=$2 ORDER BY created_at DESC`,[resourceType,resourceId]);
    return r.rows.map(x=>({id:str(x.id),resourceType:x.resource_type as ShareRecord['resourceType'],resourceId:str(x.resource_id),principalId:str(x.principal_id),principalType:x.principal_type as ShareRecord['principalType'],
      permissions:x.permissions as ContentPermission[],expiresAt:ms(x.expires_at),revokedAt:ms(x.revoked_at),createdBy:str(x.created_by),createdAt:ms(x.created_at) as number}));
  }
  async revokeShare(id:string,at:number):Promise<void>{
    await this.db().query('UPDATE shares SET revoked_at=to_timestamp($2::bigint/1000.0) WHERE id=$1 AND revoked_at IS NULL',[id,at]);
  }

  async insertPublicShareLink(link:PublicShareLinkRecord):Promise<void>{
    await this.db().query(`INSERT INTO public_share_links(id,file_id,version_id,token_hash,password_hash,expires_at,revoked_at,created_by,created_at)
      VALUES($1,$2,$3,$4,$5,to_timestamp($6::bigint/1000.0),CASE WHEN $7::bigint IS NULL THEN NULL ELSE to_timestamp($7::bigint/1000.0) END,$8,to_timestamp($9::bigint/1000.0))`,
      [link.id,link.fileId,link.versionId,link.tokenHash,link.passwordHash,link.expiresAt,link.revokedAt,link.createdBy,link.createdAt]);
  }
  private toPublicShareLink(x:Record<string,unknown>):PublicShareLinkRecord{
    return {id:str(x.id),fileId:str(x.file_id),versionId:str(x.version_id),tokenHash:str(x.token_hash).trim(),passwordHash:(x.password_hash as string|null)??null,
      expiresAt:ms(x.expires_at) as number,revokedAt:ms(x.revoked_at),createdBy:str(x.created_by),createdAt:ms(x.created_at) as number};
  }
  async getPublicShareLinkByTokenHash(tokenHash:string):Promise<PublicShareLinkRecord|undefined>{
    const r=await this.db().query('SELECT * FROM public_share_links WHERE token_hash=$1',[tokenHash]);return r.rows[0]?this.toPublicShareLink(r.rows[0]):undefined;
  }
  async listPublicShareLinks(fileId:string):Promise<PublicShareLinkRecord[]>{
    const r=await this.db().query('SELECT * FROM public_share_links WHERE file_id=$1 ORDER BY created_at DESC',[fileId]);return r.rows.map(x=>this.toPublicShareLink(x));
  }
  async getPublicShareLink(id:string):Promise<PublicShareLinkRecord|undefined>{
    const r=await this.db().query('SELECT * FROM public_share_links WHERE id=$1',[id]);return r.rows[0]?this.toPublicShareLink(r.rows[0]):undefined;
  }
  async revokePublicShareLink(id:string,at:number):Promise<void>{
    await this.db().query('UPDATE public_share_links SET revoked_at=to_timestamp($2::bigint/1000.0) WHERE id=$1 AND revoked_at IS NULL',[id,at]);
  }

  private toAccessRequest(x:Record<string,unknown>):AccessRequestRecord{
    return {id:str(x.id),fileId:str(x.file_id),requesterId:str(x.requester_id),ownerId:str(x.owner_id),permissions:x.permissions as ContentPermission[],
      reason:str(x.reason),status:x.status as AccessRequestRecord['status'],decidedBy:(x.decided_by as string|null)??null,
      decidedAt:ms(x.decided_at),createdAt:ms(x.created_at) as number};
  }
  async insertAccessRequest(request:AccessRequestRecord):Promise<void>{
    await this.db().query(`INSERT INTO access_requests(id,file_id,requester_id,owner_id,permissions,reason,status,decided_by,decided_at,created_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,CASE WHEN $9::bigint IS NULL THEN NULL ELSE to_timestamp($9::bigint/1000.0) END,to_timestamp($10::bigint/1000.0))`,
      [request.id,request.fileId,request.requesterId,request.ownerId,request.permissions,request.reason,request.status,request.decidedBy,request.decidedAt,request.createdAt]);
  }
  async getAccessRequest(id:string):Promise<AccessRequestRecord|undefined>{
    const r=await this.db().query('SELECT * FROM access_requests WHERE id=$1',[id]);return r.rows[0]?this.toAccessRequest(r.rows[0]):undefined;
  }
  async listAccessRequests(ownerIds:string[]|null,requesterId:string|null,limit:number):Promise<AccessRequestRecord[]>{
    const r=await this.db().query(`SELECT * FROM access_requests
      WHERE ($1::uuid[] IS NOT NULL AND owner_id=ANY($1::uuid[])) OR ($2::uuid IS NOT NULL AND requester_id=$2)
      ORDER BY created_at DESC LIMIT $3`,[ownerIds,requesterId,limit]);
    return r.rows.map(x=>this.toAccessRequest(x));
  }
  async decideAccessRequest(id:string,status:'approved'|'denied',decidedBy:string,at:number):Promise<boolean>{
    const r=await this.db().query(`UPDATE access_requests SET status=$2,decided_by=$3,decided_at=to_timestamp($4::bigint/1000.0)
      WHERE id=$1 AND status='pending'`,[id,status,decidedBy,at]);return (r.rowCount ?? 0) > 0;
  }

  // ---- document catalog, metadata, tags and review workflow
  async listDocumentTypes(orgUnitId:string|null):Promise<DocumentTypeRecord[]>{
    const r=await this.db().query(`SELECT * FROM document_types WHERE is_active=true AND ($1::uuid IS NULL OR org_unit_id IS NULL OR org_unit_id=$1) ORDER BY name`,[orgUnitId]);
    return r.rows.map(x=>({id:str(x.id),orgUnitId:(x.org_unit_id as string|null)??null,code:str(x.code),name:str(x.name),description:(x.description as string|null)??null,
      numberingPrefix:str(x.numbering_prefix),numberingNext:Number(x.numbering_next),numberingWidth:Number(x.numbering_width),requiresReview:Boolean(x.requires_review),
      defaultValidityDays:x.default_validity_days==null?null:Number(x.default_validity_days),isActive:Boolean(x.is_active),createdBy:(x.created_by as string|null)??null}));
  }
  async saveDocumentType(t:DocumentTypeRecord):Promise<void>{
    await this.db().query(`INSERT INTO document_types(id,org_unit_id,code,name,description,numbering_prefix,numbering_next,numbering_width,requires_review,default_validity_days,is_active,created_by,updated_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now())
      ON CONFLICT (org_unit_id,code) DO UPDATE SET name=EXCLUDED.name,description=EXCLUDED.description,numbering_prefix=EXCLUDED.numbering_prefix,
      numbering_width=EXCLUDED.numbering_width,requires_review=EXCLUDED.requires_review,default_validity_days=EXCLUDED.default_validity_days,is_active=EXCLUDED.is_active,updated_at=now()`,
      [t.id,t.orgUnitId,t.code,t.name,t.description,t.numberingPrefix,t.numberingNext,t.numberingWidth,t.requiresReview,t.defaultValidityDays,t.isActive,t.createdBy]);
  }
  async listDocumentMetadataDefinitions(typeId:string):Promise<DocumentMetadataDefinitionRecord[]>{
    const r=await this.db().query('SELECT * FROM document_metadata_definitions WHERE document_type_id=$1 ORDER BY sort_order,label',[typeId]);
    return r.rows.map(x=>({id:str(x.id),documentTypeId:str(x.document_type_id),fieldKey:str(x.field_key),label:str(x.label),valueType:x.value_type as DocumentMetadataDefinitionRecord['valueType'],
      isRequired:Boolean(x.is_required),isSearchable:Boolean(x.is_searchable),options:(x.options as string[])??[],sortOrder:Number(x.sort_order)}));
  }
  async saveDocumentMetadataDefinition(d:DocumentMetadataDefinitionRecord):Promise<void>{
    await this.db().query(`INSERT INTO document_metadata_definitions(id,document_type_id,field_key,label,value_type,is_required,is_searchable,options,sort_order)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)
      ON CONFLICT(document_type_id,field_key) DO UPDATE SET label=EXCLUDED.label,value_type=EXCLUDED.value_type,is_required=EXCLUDED.is_required,
      is_searchable=EXCLUDED.is_searchable,options=EXCLUDED.options,sort_order=EXCLUDED.sort_order`,
      [d.id,d.documentTypeId,d.fieldKey,d.label,d.valueType,d.isRequired,d.isSearchable,JSON.stringify(d.options),d.sortOrder]);
  }
  async listDocumentTags(orgUnitId:string|null):Promise<DocumentTagRecord[]>{
    const r=await this.db().query('SELECT * FROM document_tags WHERE $1::uuid IS NULL OR org_unit_id IS NULL OR org_unit_id=$1 ORDER BY normalized_name',[orgUnitId]);
    return r.rows.map(x=>({id:str(x.id),orgUnitId:(x.org_unit_id as string|null)??null,name:str(x.name),normalizedName:str(x.normalized_name),color:str(x.color),createdBy:(x.created_by as string|null)??null}));
  }
  async saveDocumentTag(t:DocumentTagRecord):Promise<void>{
    const updated=await this.db().query('UPDATE document_tags SET name=$3,normalized_name=$4,color=$5 WHERE id=$1 AND org_unit_id IS NOT DISTINCT FROM $2',[t.id,t.orgUnitId,t.name,t.normalizedName,t.color]);
    if((updated.rowCount??0)>0)return;
    await this.db().query(`INSERT INTO document_tags(id,org_unit_id,name,normalized_name,color,created_by) VALUES($1,$2,$3,$4,$5,$6)
      ON CONFLICT(org_unit_id,normalized_name) DO UPDATE SET name=EXCLUDED.name,color=EXCLUDED.color`,[t.id,t.orgUnitId,t.name,t.normalizedName,t.color,t.createdBy]);
  }
  async setFileDocumentDetails(fileId:string,typeId:string|null,number:string|null,status:string,validUntil:number|null,metadata:Record<string,unknown>):Promise<void>{
    const r=await this.db().query(`UPDATE files SET document_type_id=$2,document_number=$3,document_status=$4,
      valid_until=CASE WHEN $5::bigint IS NULL THEN NULL ELSE to_timestamp($5::bigint/1000.0) END,
      archived_at=CASE WHEN $4='archived' THEN COALESCE(archived_at,now()) ELSE NULL END,
      document_metadata=$6::jsonb,updated_at=now() WHERE id=$1 AND status='active'`,
      [fileId,typeId,number,status,validUntil,JSON.stringify(metadata)]);
    if(r.rowCount!==1)throw new Error('file not found');
  }
  async assignDocumentNumber(fileId:string,typeId:string):Promise<string>{
    return this.transaction(async()=>{
      const n=await this.db().query("UPDATE document_types SET numbering_next=numbering_next+1,updated_at=now() WHERE id=$1 AND is_active=true RETURNING numbering_next-1 AS allocated,numbering_prefix,numbering_width",[typeId]);
      const row=n.rows[0];if(!row)throw new Error('document type not found');
      const number=str(row.numbering_prefix)+String(row.allocated).padStart(Number(row.numbering_width),'0');
      const f=await this.db().query("UPDATE files SET document_type_id=$2,document_number=$3,updated_at=now() WHERE id=$1 AND status='active' AND document_number IS NULL RETURNING id",[fileId,typeId,number]);
      if(!f.rowCount)throw new Error('file not found');
      return number;
    });
  }
  async attachFileDocumentTags(fileId:string,tagIds:string[],actorId:string):Promise<void>{
    await this.transaction(async()=>{
      await this.db().query('DELETE FROM file_document_tags WHERE file_id=$1',[fileId]);
      for(const id of [...new Set(tagIds)])await this.db().query('INSERT INTO file_document_tags(file_id,tag_id,created_by) VALUES($1,$2,$3)',[fileId,id,actorId]);
    });
  }
  async listFileDocumentTags(fileId:string):Promise<DocumentTagRecord[]>{
    const r=await this.db().query('SELECT t.* FROM document_tags t JOIN file_document_tags ft ON ft.tag_id=t.id WHERE ft.file_id=$1 ORDER BY t.normalized_name',[fileId]);
    return r.rows.map(x=>({id:str(x.id),orgUnitId:(x.org_unit_id as string|null)??null,name:str(x.name),normalizedName:str(x.normalized_name),color:str(x.color),createdBy:(x.created_by as string|null)??null}));
  }
  async addDocumentComment(d:DocumentCommentRecord):Promise<void>{
    await this.db().query("INSERT INTO document_comments(id,file_id,review_id,author_id,body,created_at) VALUES($1,$2,$3,$4,$5,to_timestamp($6::bigint/1000.0))",[d.id,d.fileId,d.reviewId,d.authorId,d.body,d.createdAt]);
  }
  async listDocumentComments(fileId:string):Promise<DocumentCommentRecord[]>{
    const r=await this.db().query('SELECT * FROM document_comments WHERE file_id=$1 ORDER BY created_at,id',[fileId]);
    return r.rows.map(x=>({id:str(x.id),fileId:str(x.file_id),reviewId:(x.review_id as string|null)??null,authorId:str(x.author_id),body:str(x.body),createdAt:ms(x.created_at) as number}));
  }
  async listFileDocumentDetails(fileId:string){
    const r=await this.db().query('SELECT document_type_id,document_number,document_status,valid_until,archived_at,document_metadata FROM files WHERE id=$1',[fileId]);
    const x=r.rows[0];return x?{documentTypeId:(x.document_type_id as string|null)??null,documentNumber:(x.document_number as string|null)??null,
      documentStatus:str(x.document_status),validUntil:ms(x.valid_until),archivedAt:ms(x.archived_at),metadata:(x.document_metadata as Record<string,unknown>)??{}}:undefined;
  }
  async insertDocumentReview(review:DocumentReviewRecord,steps:DocumentReviewStepRecord[]):Promise<void>{
    await this.transaction(async()=>{
      await this.db().query(`INSERT INTO document_reviews(id,file_id,version_id,requested_by,status,current_step,submitted_at,completed_at,due_at)
        VALUES($1,$2,$3,$4,$5,$6,to_timestamp($7::bigint/1000.0),NULL,CASE WHEN $8::bigint IS NULL THEN NULL ELSE to_timestamp($8::bigint/1000.0) END)`,
        [review.id,review.fileId,review.versionId,review.requestedBy,review.status,review.currentStep,review.submittedAt,review.dueAt]);
      for(const s of steps) await this.db().query(`INSERT INTO document_review_steps(id,review_id,step_no,reviewer_id,decision,comment,decided_at)
        VALUES($1,$2,$3,$4,$5,$6,CASE WHEN $7::bigint IS NULL THEN NULL ELSE to_timestamp($7::bigint/1000.0) END)`,
        [s.id,s.reviewId,s.stepNo,s.reviewerId,s.decision,s.comment,s.decidedAt]);
    });
  }
  async getDocumentReview(id:string):Promise<DocumentReviewRecord|undefined>{
    const r=await this.db().query('SELECT * FROM document_reviews WHERE id=$1',[id]);const x=r.rows[0];return x?{id:str(x.id),fileId:str(x.file_id),versionId:str(x.version_id),requestedBy:str(x.requested_by),
      status:x.status as DocumentReviewRecord['status'],currentStep:Number(x.current_step),submittedAt:ms(x.submitted_at) as number,completedAt:ms(x.completed_at),dueAt:ms(x.due_at)}:undefined;
  }
  async listDocumentReviews(fileId:string,reviewerId:string|null){
    const r=await this.db().query(`SELECT r.* FROM document_reviews r WHERE r.file_id=$1 AND ($2::uuid IS NULL OR EXISTS(SELECT 1 FROM document_review_steps s WHERE s.review_id=r.id AND s.reviewer_id=$2))
      ORDER BY r.submitted_at DESC`,[fileId,reviewerId]);
    const out=[];
    for(const x of r.rows){
      const review:DocumentReviewRecord={id:str(x.id),fileId:str(x.file_id),versionId:str(x.version_id),requestedBy:str(x.requested_by),status:x.status as DocumentReviewRecord['status'],currentStep:Number(x.current_step),submittedAt:ms(x.submitted_at) as number,completedAt:ms(x.completed_at),dueAt:ms(x.due_at)};
      const [sr,er]=await Promise.all([this.db().query('SELECT * FROM document_review_steps WHERE review_id=$1 ORDER BY step_no,created_at',[review.id]),this.db().query('SELECT * FROM document_workflow_events WHERE review_id=$1 ORDER BY occurred_at,id',[review.id])]);
      out.push({review,steps:sr.rows.map(s=>({id:str(s.id),reviewId:str(s.review_id),stepNo:Number(s.step_no),reviewerId:str(s.reviewer_id),decision:s.decision as DocumentReviewStepRecord['decision'],comment:(s.comment as string|null)??null,decidedAt:ms(s.decided_at)})),
        events:er.rows.map(e=>({id:str(e.id),reviewId:str(e.review_id),actorId:(e.actor_id as string|null)??null,action:e.action as DocumentWorkflowEventRecord['action'],fromStatus:(e.from_status as string|null)??null,toStatus:(e.to_status as string|null)??null,comment:(e.comment as string|null)??null,occurredAt:ms(e.occurred_at) as number}))});
    }
    return out;
  }
  async listAssignedDocumentReviews(reviewerId:string){
    const r=await this.db().query(`SELECT r.*,f.display_name FROM document_reviews r JOIN files f ON f.id=r.file_id
      WHERE r.status='pending' AND EXISTS(SELECT 1 FROM document_review_steps s WHERE s.review_id=r.id AND s.reviewer_id=$1 AND s.step_no=r.current_step AND s.decision='pending')
      ORDER BY r.due_at NULLS LAST,r.submitted_at`,[reviewerId]);
    const out=[];
    for(const x of r.rows){
      const review:DocumentReviewRecord={id:str(x.id),fileId:str(x.file_id),versionId:str(x.version_id),requestedBy:str(x.requested_by),status:x.status as DocumentReviewRecord['status'],currentStep:Number(x.current_step),submittedAt:ms(x.submitted_at) as number,completedAt:ms(x.completed_at),dueAt:ms(x.due_at)};
      const [sr,er]=await Promise.all([this.db().query('SELECT * FROM document_review_steps WHERE review_id=$1 ORDER BY step_no,created_at',[review.id]),this.db().query('SELECT * FROM document_workflow_events WHERE review_id=$1 ORDER BY occurred_at,id',[review.id])]);
      out.push({review,fileName:str(x.display_name),steps:sr.rows.map(s=>({id:str(s.id),reviewId:str(s.review_id),stepNo:Number(s.step_no),reviewerId:str(s.reviewer_id),decision:s.decision as DocumentReviewStepRecord['decision'],comment:(s.comment as string|null)??null,decidedAt:ms(s.decided_at)})),
        events:er.rows.map(e=>({id:str(e.id),reviewId:str(e.review_id),actorId:(e.actor_id as string|null)??null,action:e.action as DocumentWorkflowEventRecord['action'],fromStatus:(e.from_status as string|null)??null,toStatus:(e.to_status as string|null)??null,comment:(e.comment as string|null)??null,occurredAt:ms(e.occurred_at) as number}))});
    }
    return out;
  }
  async reassignDocumentReviewStep(reviewId:string,stepNo:number,reviewerId:string,comment:string|null):Promise<boolean>{
    return this.transaction(async()=>{
      const review=await this.db().query("SELECT id FROM document_reviews WHERE id=$1 AND status='pending' AND current_step=$2 FOR UPDATE",[reviewId,stepNo]);
      if(!review.rowCount)return false;
      const current=await this.db().query("SELECT id FROM document_review_steps WHERE review_id=$1 AND step_no=$2 AND decision='pending' FOR UPDATE",[reviewId,stepNo]);
      const currentId=current.rows[0]?.id;if(!currentId)return false;
      const duplicate=await this.db().query("SELECT 1 FROM document_review_steps WHERE review_id=$1 AND step_no=$2 AND reviewer_id=$3 AND id<>$4",[reviewId,stepNo,reviewerId,currentId]);
      if(duplicate.rowCount)return false;
      const r=await this.db().query(`UPDATE document_review_steps SET reviewer_id=$3,decision='pending',comment=$4,decided_at=NULL
        WHERE id=$1 AND decision='pending' RETURNING id`,[currentId,stepNo,reviewerId,comment]);
      return (r.rowCount??0)>0;
    });
  }
  async decideDocumentReviewStep(reviewId:string,reviewerId:string,decision:'approved'|'rejected',comment:string|null,at:number):Promise<boolean>{
    return this.transaction(async()=>{
      const rr=await this.db().query("SELECT * FROM document_reviews WHERE id=$1 AND status='pending' FOR UPDATE",[reviewId]);const review=rr.rows[0];if(!review)return false;
      const step=await this.db().query("UPDATE document_review_steps SET decision=$3,comment=$4,decided_at=to_timestamp($5::bigint/1000.0) WHERE review_id=$1 AND reviewer_id=$2 AND step_no=$6 AND decision='pending' RETURNING id",
        [reviewId,reviewerId,decision,comment,at,Number(review.current_step)]);
      if(!step.rowCount)return false;
      if(decision==='rejected'){
        await this.db().query("UPDATE document_reviews SET status='rejected',completed_at=to_timestamp($2::bigint/1000.0) WHERE id=$1",[reviewId,at]);
        await this.db().query("UPDATE files SET document_status='rejected',updated_at=now() WHERE id=$1",[review.file_id]);
        await this.db().query("UPDATE document_review_steps SET decision='skipped' WHERE review_id=$1 AND decision='pending'",[reviewId]);
      }else{
        const pending=await this.db().query("SELECT count(*)::int AS n FROM document_review_steps WHERE review_id=$1 AND step_no=$2 AND decision='pending'",[reviewId,Number(review.current_step)]);
        if(Number(pending.rows[0]?.n??0)===0){
          const next=await this.db().query("SELECT min(step_no)::int AS n FROM document_review_steps WHERE review_id=$1 AND step_no>$2",[reviewId,Number(review.current_step)]);
          if(next.rows[0]?.n==null){
            await this.db().query("UPDATE document_reviews SET status='approved',completed_at=to_timestamp($2::bigint/1000.0) WHERE id=$1",[reviewId,at]);
            await this.db().query("UPDATE files SET document_status='approved',updated_at=now() WHERE id=$1",[review.file_id]);
          }else await this.db().query("UPDATE document_reviews SET current_step=$2 WHERE id=$1",[reviewId,Number(next.rows[0].n)]);
        }
      }
      return true;
    });
  }
  async appendDocumentWorkflowEvent(e:DocumentWorkflowEventRecord):Promise<void>{
    await this.db().query(`INSERT INTO document_workflow_events(review_id,actor_id,action,from_status,to_status,comment,occurred_at)
      VALUES($1,$2,$3,$4,$5,$6,to_timestamp($7::bigint/1000.0))`,[e.reviewId,e.actorId,e.action,e.fromStatus,e.toStatus,e.comment,e.occurredAt]);
  }
  async searchDocuments(ownerIds:string[]|null,query:string,filters:{typeId?:string;status?:string;tagId?:string;ownerId?:string;orgUnitId?:string;from?:number;to?:number;metadataKey?:string;metadataValue?:string},limit:number):Promise<DocumentSearchResult[]>{
    const q=query.trim();
    const r=await this.db().query(`SELECT f.id,f.display_name,f.owner_id,f.folder_id,f.status,f.current_version_id,v.size_bytes,v.scan_state,
      (SELECT count(*)::int FROM file_versions vv WHERE vv.file_id=f.id) AS version_count,f.updated_at,
      dt.name AS document_type_name,f.document_number,f.document_status,f.valid_until,
      CASE WHEN $1='' THEN '' WHEN si.extracted_text IS NOT NULL AND si.extraction_status='ready'
        THEN ts_headline('simple',si.extracted_text,plainto_tsquery('simple',$1),'MaxWords=28,MinWords=8,ShortWord=3')
        ELSE '' END AS snippet,
      COALESCE((SELECT array_agg(t.name ORDER BY t.normalized_name) FROM file_document_tags ft JOIN document_tags t ON t.id=ft.tag_id WHERE ft.file_id=f.id),'{}') AS tag_names
      FROM files f JOIN users u ON u.id=f.owner_id LEFT JOIN file_versions v ON v.id=f.current_version_id
      LEFT JOIN document_types dt ON dt.id=f.document_type_id
      LEFT JOIN document_search_index si ON si.file_id=f.id AND si.version_id=f.current_version_id
      WHERE f.status='active' AND ($2::uuid[] IS NULL OR f.owner_id=ANY($2::uuid[]))
        AND ($1='' OR f.display_name ILIKE '%'||$1||'%' OR EXISTS(SELECT 1 FROM document_metadata_definitions md WHERE md.document_type_id=f.document_type_id AND md.is_searchable AND f.document_metadata->>md.field_key ILIKE '%'||$1||'%') OR (si.search_vector @@ plainto_tsquery('simple',$1)))
        AND ($3::uuid IS NULL OR f.document_type_id=$3)
        AND ($4::text IS NULL OR f.document_status=$4)
        AND ($5::uuid IS NULL OR EXISTS(SELECT 1 FROM file_document_tags ft WHERE ft.file_id=f.id AND ft.tag_id=$5))
        AND ($6::uuid IS NULL OR f.owner_id=$6)
        AND ($7::uuid IS NULL OR u.org_unit_id=$7)
        AND ($8::bigint IS NULL OR v.created_at>=to_timestamp($8::bigint/1000.0))
        AND ($9::bigint IS NULL OR v.created_at<=to_timestamp($9::bigint/1000.0))
        AND ($11::text IS NULL OR EXISTS(SELECT 1 FROM document_metadata_definitions md WHERE md.document_type_id=f.document_type_id AND md.field_key=$11 AND md.is_searchable AND COALESCE(f.document_metadata->>$11,'') ILIKE '%'||$12||'%'))
      ORDER BY f.updated_at DESC LIMIT $10`,
      [q,ownerIds,filters.typeId??null,filters.status??null,filters.tagId??null,filters.ownerId??null,filters.orgUnitId??null,filters.from??null,filters.to??null,limit,filters.metadataKey??null,filters.metadataValue??'']);
    return r.rows.map(x=>({file:{id:str(x.id),name:str(x.display_name),ownerId:str(x.owner_id),folderId:str(x.folder_id),status:x.status as FileListItem['status'],
      currentVersionId:(x.current_version_id as string|null)??null,sizeBytes:x.size_bytes==null?null:big(x.size_bytes),scanState:(x.scan_state as FileListItem['scanState'])??null,
      versionCount:Number(x.version_count),updatedAt:ms(x.updated_at) as number},documentTypeName:(x.document_type_name as string|null)??null,
      documentNumber:(x.document_number as string|null)??null,documentStatus:str(x.document_status),validUntil:ms(x.valid_until),snippet:str(x.snippet),
      tagNames:(x.tag_names as string[])??[]}));
  }
  async saveSearch(s:SavedSearchRecord):Promise<void>{
    await this.db().query(`INSERT INTO saved_searches(id,owner_id,org_unit_id,name,query_spec,is_shared,created_at,updated_at)
      VALUES($1,$2,$3,$4,$5::jsonb,$6,to_timestamp($7::bigint/1000.0),to_timestamp($8::bigint/1000.0))
      ON CONFLICT(owner_id,name) DO UPDATE SET org_unit_id=EXCLUDED.org_unit_id,query_spec=EXCLUDED.query_spec,is_shared=EXCLUDED.is_shared,updated_at=EXCLUDED.updated_at`,
      [s.id,s.ownerId,s.orgUnitId,s.name,JSON.stringify(s.querySpec),s.isShared,s.createdAt,s.updatedAt]);
  }
  async enqueueDocumentExpiryReminders(now:number):Promise<void>{
    await this.db().query(`INSERT INTO document_expiry_reminders(file_id,valid_until,lead_days,available_at)
      SELECT f.id,f.valid_until,d.lead_days,to_timestamp($1::bigint/1000.0) FROM files f CROSS JOIN (VALUES (30),(7),(1)) AS d(lead_days)
      WHERE f.status='active' AND f.document_status NOT IN ('archived','expired') AND f.valid_until IS NOT NULL
        AND f.valid_until>to_timestamp($1::bigint/1000.0)
        AND f.valid_until<=to_timestamp(($1::bigint+d.lead_days::bigint*86400000)/1000.0)
        AND f.valid_until>to_timestamp(($1::bigint+(d.lead_days::bigint-1)*86400000)/1000.0)
      ON CONFLICT(file_id,valid_until,lead_days) DO NOTHING`,[now]);
  }
  async claimDocumentExpiryReminders(limit:number,now:number,leaseMs:number):Promise<DocumentExpiryReminderRecord[]>{
    const r=await this.db().query(`WITH picked AS (
      SELECT d.id,d.file_id FROM document_expiry_reminders d WHERE d.status IN ('queued','processing')
        AND d.available_at<=to_timestamp($1::bigint/1000.0) AND (d.locked_until IS NULL OR d.locked_until<=to_timestamp($1::bigint/1000.0))
      ORDER BY d.available_at,d.id FOR UPDATE OF d SKIP LOCKED LIMIT $2
    )
    UPDATE document_expiry_reminders d SET status='processing',attempts=d.attempts+1,locked_until=to_timestamp(($1::bigint+$3::bigint)/1000.0)
    FROM picked p JOIN files f ON f.id=p.file_id JOIN users u ON u.id=f.owner_id
    WHERE d.id=p.id RETURNING d.id,d.file_id,d.valid_until,d.lead_days,d.attempts,f.display_name,u.email`,[now,limit,leaseMs]);
    return r.rows.map(x=>({id:str(x.id),fileId:str(x.file_id),validUntil:ms(x.valid_until) as number,leadDays:Number(x.lead_days),attempts:Number(x.attempts),fileName:str(x.display_name),email:str(x.email)}));
  }
  async completeDocumentExpiryReminder(id:string,success:boolean,error:string|null,now:number):Promise<void>{
    await this.db().query(`UPDATE document_expiry_reminders SET status=CASE WHEN $2 THEN 'sent' WHEN attempts<5 THEN 'queued' ELSE 'failed' END,
      sent_at=CASE WHEN $2 THEN to_timestamp($4::bigint/1000.0) ELSE sent_at END,locked_until=NULL,last_error=$3,
      available_at=CASE WHEN NOT $2 AND attempts<5 THEN to_timestamp(($4::bigint+LEAST(3600000,60000*(2^GREATEST(0,attempts-1))))/1000.0) ELSE available_at END
      WHERE id=$1::bigint`,[id,success,error,now]);
  }
  async claimDocumentExtractionJobs(limit:number,now:number,leaseMs:number):Promise<DocumentExtractionJobRecord[]>{
    await this.db().query(`UPDATE document_extraction_jobs j SET status='completed',locked_until=NULL,last_error='superseded by a newer current version',completed_at=to_timestamp($1::bigint/1000.0) FROM files f WHERE f.id=j.file_id AND f.current_version_id IS DISTINCT FROM j.version_id AND j.status IN ('queued','processing')`,[now]);
    await this.db().query(`INSERT INTO document_extraction_jobs(file_id,version_id)
      SELECT f.id,v.id FROM file_versions v JOIN files f ON f.id=v.file_id AND f.current_version_id=v.id
      WHERE v.scan_state='clean' AND f.status='active'
      ON CONFLICT(version_id) DO NOTHING`);
    const r=await this.db().query(`WITH picked AS (
      SELECT j.id,j.version_id FROM document_extraction_jobs j JOIN files f ON f.id=j.file_id AND f.current_version_id=j.version_id
      WHERE j.status IN ('queued','processing') AND j.available_at<=to_timestamp($1::bigint/1000.0)
        AND (j.locked_until IS NULL OR j.locked_until<=to_timestamp($1::bigint/1000.0))
      ORDER BY j.available_at,j.id FOR UPDATE OF j SKIP LOCKED LIMIT $2
    )
    UPDATE document_extraction_jobs j SET status='processing',attempts=j.attempts+1,
      locked_until=to_timestamp(($1::bigint+$3::bigint)/1000.0)
    FROM picked p JOIN file_versions v ON v.id=p.version_id
    WHERE j.id=p.id RETURNING j.id,j.file_id,j.version_id,v.blob_key,v.detected_mime,j.attempts`,[now,limit,leaseMs]);
    return r.rows.map(x=>({id:str(x.id),fileId:str(x.file_id),versionId:str(x.version_id),blobKey:str(x.blob_key),detectedMime:(x.detected_mime as string|null)??null,attempts:Number(x.attempts)}));
  }
  async completeDocumentExtractionJob(id:string,text:string,status:'ready'|'unsupported'|'failed',error:string|null,now:number):Promise<void>{
    await this.transaction(async()=>{
      const job=await this.db().query('SELECT file_id,version_id,attempts FROM document_extraction_jobs WHERE id=$1::bigint FOR UPDATE',[id]);const x=job.rows[0];if(!x)return;
      const finalStatus=status==='failed'&&Number(x.attempts)<3?'queued':status==='failed'?'failed':'completed';
      await this.db().query(`UPDATE document_extraction_jobs SET status=$2,locked_until=NULL,last_error=$3,
        available_at=CASE WHEN $2='queued' THEN to_timestamp(($4::bigint+LEAST(300000,30000*(2^GREATEST(0,attempts-1))))/1000.0) ELSE available_at END,
        completed_at=CASE WHEN $2='completed' OR $2='failed' THEN to_timestamp($4::bigint/1000.0) ELSE NULL END WHERE id=$1::bigint`,
        [id,finalStatus,error,now]);
      await this.db().query(`INSERT INTO document_search_index(file_id,version_id,extracted_text,extraction_status,extraction_error,indexed_at)
        SELECT f.id,$2,$3,$4,$5,CASE WHEN $4='ready' THEN to_timestamp($6::bigint/1000.0) ELSE NULL END
        FROM files f WHERE f.id=$1 AND f.current_version_id=$2
        ON CONFLICT(file_id) DO UPDATE SET version_id=EXCLUDED.version_id,extracted_text=EXCLUDED.extracted_text,
        extraction_status=EXCLUDED.extraction_status,extraction_error=EXCLUDED.extraction_error,indexed_at=EXCLUDED.indexed_at
        WHERE EXCLUDED.version_id=(SELECT current_version_id FROM files WHERE id=EXCLUDED.file_id)`,
        [x.file_id,x.version_id,status==='ready'?text.slice(0,10_000_000):'',status,error,now]);
    });
  }
  async listSavedSearches(ownerId:string,orgUnitId:string|null):Promise<SavedSearchRecord[]>{
    const r=await this.db().query('SELECT * FROM saved_searches WHERE owner_id=$1 OR (is_shared=true AND org_unit_id=$2) ORDER BY updated_at DESC',[ownerId,orgUnitId]);
    return r.rows.map(x=>({id:str(x.id),ownerId:str(x.owner_id),orgUnitId:(x.org_unit_id as string|null)??null,name:str(x.name),querySpec:(x.query_spec as Record<string,unknown>)??{},isShared:Boolean(x.is_shared),createdAt:ms(x.created_at) as number,updatedAt:ms(x.updated_at) as number}));
  }
  async listDocumentExpiry(ownerIds:string[]|null,before:number,after:number,limit:number){
    const r=await this.db().query(`SELECT f.id,f.display_name,f.owner_id,f.valid_until FROM files f
      WHERE f.status='active' AND f.valid_until IS NOT NULL AND f.valid_until BETWEEN to_timestamp($2::bigint/1000.0) AND to_timestamp($3::bigint/1000.0)
      AND f.document_status NOT IN ('archived','expired') AND ($1::uuid[] IS NULL OR f.owner_id=ANY($1::uuid[])) ORDER BY f.valid_until LIMIT $4`,[ownerIds,before,after,limit]);
    return r.rows.map(x=>({fileId:str(x.id),name:str(x.display_name),ownerId:str(x.owner_id),validUntil:ms(x.valid_until) as number}));
  }

  // ---- audit, quarantine and metrics
  async listAudit(actorIds:string[]|null,limit:number,beforeId:string|null):Promise<AuditRow[]>{
    const r=await this.db().query(`SELECT id,occurred_at,actor_id,action,resource_type,resource_id,outcome,metadata
      FROM audit_events WHERE ($1::uuid[] IS NULL OR actor_id=ANY($1::uuid[])) AND ($2::bigint IS NULL OR id<$2::bigint)
      ORDER BY id DESC LIMIT $3`,[actorIds,beforeId,limit]);
    return r.rows.map(x=>({id:str(x.id),at:ms(x.occurred_at) as number,actorId:(x.actor_id as string|null)??null,action:str(x.action),
      resourceType:(x.resource_type as string|null)??null,resourceId:(x.resource_id as string|null)??null,outcome:str(x.outcome),metadata:(x.metadata as Record<string,unknown>)??{}}));
  }
  async listQuarantine(ownerIds:string[]|null,limit:number):Promise<QuarantineItem[]>{
    const r=await this.db().query(`SELECT v.id AS version_id,f.id AS file_id,f.display_name,f.owner_id,v.scan_state,v.reject_reason,v.size_bytes,v.detected_mime
      FROM file_versions v JOIN files f ON f.id=v.file_id WHERE v.scan_state IN ('quarantined','scanning','rejected','failed')
      AND ($1::uuid[] IS NULL OR f.owner_id=ANY($1::uuid[])) ORDER BY v.created_at DESC LIMIT $2`,[ownerIds,limit]);
    return r.rows.map(x=>({versionId:str(x.version_id),fileId:str(x.file_id),fileName:str(x.display_name),ownerId:str(x.owner_id),
      scanState:x.scan_state as QuarantineItem['scanState'],rejectReason:(x.reject_reason as string|null)??null,sizeBytes:big(x.size_bytes),detectedMime:(x.detected_mime as string|null)??null}));
  }
  async saveDocumentAISuggestion(s:DocumentAISuggestionRecord):Promise<void>{
    await this.db().query(`INSERT INTO document_ai_suggestions(file_id,version_id,suggested_type_id,confidence,explanation,model,created_at)
      SELECT f.id,$2,$3,$4,$5,$6,to_timestamp($7::bigint/1000.0) FROM files f WHERE f.id=$1 AND f.current_version_id=$2
      ON CONFLICT(file_id) DO UPDATE SET version_id=EXCLUDED.version_id,suggested_type_id=EXCLUDED.suggested_type_id,
      confidence=EXCLUDED.confidence,explanation=EXCLUDED.explanation,model=EXCLUDED.model,created_at=EXCLUDED.created_at
      WHERE EXCLUDED.version_id=(SELECT current_version_id FROM files WHERE id=EXCLUDED.file_id)`,
      [s.fileId,s.versionId,s.suggestedTypeId,s.confidence,s.explanation,s.model,s.createdAt]);
  }
  async getDocumentAISuggestion(fileId:string):Promise<DocumentAISuggestionRecord|undefined>{
    const r=await this.db().query('SELECT s.* FROM document_ai_suggestions s JOIN files f ON f.id=s.file_id AND f.current_version_id=s.version_id WHERE s.file_id=$1',[fileId]);const x=r.rows[0];
    return x?{fileId:str(x.file_id),versionId:str(x.version_id),suggestedTypeId:str(x.suggested_type_id),confidence:Number(x.confidence),explanation:str(x.explanation),model:str(x.model),createdAt:ms(x.created_at) as number}:undefined;
  }
  async expireDocuments(now:number):Promise<number>{
    const r=await this.db().query(`UPDATE files SET document_status='expired',updated_at=now()
      WHERE status='active' AND valid_until IS NOT NULL AND valid_until<=to_timestamp($1::bigint/1000.0)
      AND document_status IN ('draft','approved') RETURNING id`,[now]);
    return r.rowCount??0;
  }
  async getDocumentReport(ownerIds:string[]|null,filters:{from:number;to:number;orgUnitId?:string},now:number):Promise<DocumentReportRecord>{
    const scope=ownerIds;
    const totals=await this.db().query(`SELECT
      (SELECT count(*)::int FROM files f JOIN users u ON u.id=f.owner_id WHERE f.status='active'
        AND f.created_at BETWEEN to_timestamp($2::bigint/1000.0) AND to_timestamp($3::bigint/1000.0)
        AND ($1::uuid[] IS NULL OR f.owner_id=ANY($1::uuid[])) AND ($4::uuid IS NULL OR u.org_unit_id=$4)) AS active_documents,
      (SELECT count(*)::int FROM users u WHERE u.status='active' AND ($1::uuid[] IS NULL OR u.id=ANY($1::uuid[])) AND ($4::uuid IS NULL OR u.org_unit_id=$4)) AS active_users,
      (SELECT COALESCE(sum(uu.used_bytes),0)::bigint FROM user_usage uu JOIN users u ON u.id=uu.user_id WHERE ($1::uuid[] IS NULL OR uu.user_id=ANY($1::uuid[])) AND ($4::uuid IS NULL OR u.org_unit_id=$4)) AS storage_bytes,
      (SELECT COALESCE(sum(u.quota_bytes),0)::bigint FROM users u WHERE ($1::uuid[] IS NULL OR u.id=ANY($1::uuid[])) AND ($4::uuid IS NULL OR u.org_unit_id=$4)) AS quota_bytes,
      (SELECT CASE WHEN COALESCE(sum(u.quota_bytes),0)>0 THEN round(COALESCE(sum(uu.used_bytes),0)*100.0/sum(u.quota_bytes),1) ELSE NULL END FROM users u JOIN user_usage uu ON uu.user_id=u.id WHERE ($1::uuid[] IS NULL OR u.id=ANY($1::uuid[])) AND ($4::uuid IS NULL OR u.org_unit_id=$4)) AS quota_usage_percent,
      (SELECT count(*)::int FROM audit_events a WHERE a.occurred_at BETWEEN to_timestamp($2::bigint/1000.0) AND to_timestamp($3::bigint/1000.0)
        AND ($1::uuid[] IS NULL OR a.actor_id=ANY($1::uuid[])) AND a.action ILIKE '%upload%') AS uploads,
      (SELECT count(*)::int FROM audit_events a WHERE a.occurred_at BETWEEN to_timestamp($2::bigint/1000.0) AND to_timestamp($3::bigint/1000.0)
        AND ($1::uuid[] IS NULL OR a.actor_id=ANY($1::uuid[])) AND a.action ILIKE '%download%') AS downloads,
      (SELECT count(*)::int FROM shares s WHERE s.created_at BETWEEN to_timestamp($2::bigint/1000.0) AND to_timestamp($3::bigint/1000.0)
        AND ($1::uuid[] IS NULL OR s.created_by=ANY($1::uuid[]))) AS shares,
      (SELECT count(*)::int FROM audit_events a WHERE a.occurred_at BETWEEN to_timestamp($2::bigint/1000.0) AND to_timestamp($3::bigint/1000.0)
        AND ($1::uuid[] IS NULL OR a.actor_id=ANY($1::uuid[]))) AS audit_events,
      (SELECT count(*)::int FROM file_versions v JOIN files f ON f.id=v.file_id JOIN users u ON u.id=f.owner_id
        WHERE v.scan_state IN ('quarantined','rejected','failed') AND v.created_at BETWEEN to_timestamp($2::bigint/1000.0) AND to_timestamp($3::bigint/1000.0)
        AND ($1::uuid[] IS NULL OR f.owner_id=ANY($1::uuid[])) AND ($4::uuid IS NULL OR u.org_unit_id=$4)) AS quarantined_versions,
      (SELECT count(*)::int FROM document_reviews r JOIN files f ON f.id=r.file_id JOIN users u ON u.id=f.owner_id
        WHERE r.status='pending' AND ($1::uuid[] IS NULL OR f.owner_id=ANY($1::uuid[])) AND ($4::uuid IS NULL OR u.org_unit_id=$4)) AS review_backlog,
      (SELECT count(*)::int FROM files f JOIN users u ON u.id=f.owner_id WHERE f.status='active' AND f.valid_until BETWEEN to_timestamp($5::bigint/1000.0) AND to_timestamp(($5::bigint+30::bigint*86400000)/1000.0)
        AND ($1::uuid[] IS NULL OR f.owner_id=ANY($1::uuid[])) AND ($4::uuid IS NULL OR u.org_unit_id=$4)) AS expiring_documents`,
      [scope,filters.from,filters.to,filters.orgUnitId??null,now]);
    const typeRows=await this.db().query(`SELECT COALESCE(dt.name,'بدون نوع') AS label,count(*)::int AS count FROM files f JOIN users u ON u.id=f.owner_id
      LEFT JOIN document_types dt ON dt.id=f.document_type_id WHERE f.status='active' AND f.created_at BETWEEN to_timestamp($2::bigint/1000.0) AND to_timestamp($3::bigint/1000.0)
      AND ($1::uuid[] IS NULL OR f.owner_id=ANY($1::uuid[])) AND ($4::uuid IS NULL OR u.org_unit_id=$4) GROUP BY dt.name ORDER BY count DESC LIMIT 20`,
      [scope,filters.from,filters.to,filters.orgUnitId??null]);
    const unitRows=await this.db().query(`SELECT ou.name AS label,count(*)::int AS count FROM files f JOIN users u ON u.id=f.owner_id JOIN org_units ou ON ou.id=u.org_unit_id
      WHERE f.status='active' AND f.created_at BETWEEN to_timestamp($2::bigint/1000.0) AND to_timestamp($3::bigint/1000.0)
      AND ($1::uuid[] IS NULL OR f.owner_id=ANY($1::uuid[])) AND ($4::uuid IS NULL OR u.org_unit_id=$4) GROUP BY ou.name ORDER BY count DESC LIMIT 20`,
      [scope,filters.from,filters.to,filters.orgUnitId??null]);
    const activityRows=await this.db().query(`SELECT to_char(date_trunc('day',a.occurred_at),'YYYY-MM-DD') AS day,
      count(*) FILTER (WHERE a.action ILIKE '%upload%')::int AS uploads,
      count(*) FILTER (WHERE a.action ILIKE '%download%')::int AS downloads,
      count(*) FILTER (WHERE a.action ILIKE '%share%')::int AS shares,count(*)::int AS events
      FROM audit_events a WHERE a.occurred_at BETWEEN to_timestamp($2::bigint/1000.0) AND to_timestamp($3::bigint/1000.0)
      AND ($1::uuid[] IS NULL OR a.actor_id=ANY($1::uuid[])) GROUP BY date_trunc('day',a.occurred_at) ORDER BY date_trunc('day',a.occurred_at)`,
      [scope,filters.from,filters.to]);
    const x=totals.rows[0]??{};
    return {generatedAt:now,from:filters.from,to:filters.to,totals:{activeDocuments:Number(x.active_documents??0),activeUsers:Number(x.active_users??0),storageBytes:String(x.storage_bytes??0),quotaBytes:String(x.quota_bytes??0),quotaUsagePercent:x.quota_usage_percent==null?null:Number(x.quota_usage_percent),
      uploads:Number(x.uploads??0),downloads:Number(x.downloads??0),shares:Number(x.shares??0),auditEvents:Number(x.audit_events??0),
      quarantinedVersions:Number(x.quarantined_versions??0),reviewBacklog:Number(x.review_backlog??0),expiringDocuments:Number(x.expiring_documents??0)},
      byType:typeRows.rows.map(r=>({label:str(r.label),count:Number(r.count)})),byOrgUnit:unitRows.rows.map(r=>({label:str(r.label),count:Number(r.count)})),
      activity:activityRows.rows.map(r=>({day:str(r.day),uploads:Number(r.uploads),downloads:Number(r.downloads),shares:Number(r.shares),events:Number(r.events)}))};
  }
  async metrics():Promise<MetricsSnapshot>{
    const r=await this.db().query(`SELECT
      (SELECT count(*) FROM upload_sessions WHERE state IN ('created','uploading','finalizing'))::int AS open_uploads,
      (SELECT count(*) FROM outbox WHERE topic='scan' AND processed_at IS NULL)::int AS queued_scan_jobs,
      (SELECT count(*) FROM file_versions WHERE scan_state='quarantined')::int AS quarantined_versions,
      (SELECT count(*) FROM file_versions WHERE scan_state='rejected')::int AS rejected_versions,
      (SELECT count(*) FROM file_versions WHERE scan_state='failed')::int AS failed_versions,
      (SELECT count(*) FROM users WHERE status='active')::int AS active_users,
      (SELECT count(*) FROM files WHERE status='active')::int AS active_files,
      (SELECT COALESCE(sum(used_bytes),0)::bigint FROM user_usage) AS used_bytes`);
    const x=r.rows[0];if(x===undefined)throw new Error('metrics query returned no row');return {openUploads:Number(x.open_uploads),queuedScanJobs:Number(x.queued_scan_jobs),quarantinedVersions:Number(x.quarantined_versions),
      rejectedVersions:Number(x.rejected_versions),failedVersions:Number(x.failed_versions),activeUsers:Number(x.active_users),activeFiles:Number(x.active_files),usedBytes:big(x.used_bytes)};
  }

  // ---- leased database outbox and upload maintenance
  async claimScanJobs(limit:number,now:number,leaseMs:number):Promise<{id:string;job:ScanJob}[]>{
    const r=await this.db().query(`WITH picked AS (
      SELECT id FROM outbox WHERE topic='scan' AND processed_at IS NULL AND available_at<=to_timestamp($1::bigint/1000.0)
        AND (locked_until IS NULL OR locked_until<=to_timestamp($1::bigint/1000.0))
      ORDER BY id FOR UPDATE SKIP LOCKED LIMIT $2
    ) UPDATE outbox o SET locked_until=to_timestamp(($1::bigint+$3::bigint)/1000.0),attempts=o.attempts+1
      FROM picked WHERE o.id=picked.id RETURNING o.id,o.payload,o.attempts`,[now,limit,leaseMs]);
    await Promise.all(r.rows.map(async x => {
      const p=x.payload as Record<string,unknown>;
      await this.db().query("UPDATE scan_jobs SET state='running',attempt=$2,started_at=now(),updated_at=now() WHERE file_version_id=$1",[p.versionId,Number(p.attempt)]);
    }));
    return r.rows.map(x=>({id:str(x.id),job:{versionId:str((x.payload as Record<string,unknown>).versionId),attempt:Number((x.payload as Record<string,unknown>).attempt),delayMs:0}}));
  }
  async completeScanJob(id:string):Promise<void>{
    await this.transaction(async()=>{
      const r=await this.db().query("SELECT payload FROM outbox WHERE id=$1::bigint FOR UPDATE",[id]);
      const versionId=(r.rows[0]?.payload as Record<string,unknown>|undefined)?.versionId;
      await this.db().query('UPDATE outbox SET processed_at=now(),locked_until=NULL WHERE id=$1::bigint',[id]);
      if(typeof versionId!=='string') return;
      const pending=await this.db().query("SELECT EXISTS(SELECT 1 FROM outbox WHERE topic='scan' AND processed_at IS NULL AND payload->>'versionId'=$1) AS pending",[versionId]);
      const state=await this.db().query('SELECT scan_state,reject_reason FROM file_versions WHERE id=$1',[versionId]);
      const scanState=state.rows[0]?.scan_state;
      const rejectReason=state.rows[0]?.reject_reason;
      const limited=rejectReason==='scan_limit'||rejectReason==='archive_limit'||rejectReason==='archive_policy_violation';
      const next=pending.rows[0]?.pending===true?'queued':scanState==='clean'?'clean':scanState==='rejected'?(limited?'skipped_limit':'infected'):scanState==='failed'?'error':'queued';
      await this.db().query('UPDATE scan_jobs SET state=$2,finished_at=CASE WHEN $2=\'queued\' THEN NULL ELSE now() END,updated_at=now() WHERE file_version_id=$1',[versionId,next]);
    });
  }
  async listUploadsForUser(userId:string):Promise<UploadSessionRecord[]>{
    const r=await this.db().query(`${UPLOAD_SELECT} WHERE user_id=$1 AND state IN ('created','uploading','finalizing') ORDER BY created_at`,[userId]);return r.rows.map(toUpload);
  }
  async listExpiredUploads(now:number,limit:number):Promise<UploadSessionRecord[]>{
    const r=await this.db().query(`${UPLOAD_SELECT} WHERE state IN ('created','uploading') AND expires_at<=to_timestamp($1::bigint/1000.0) ORDER BY expires_at LIMIT $2`,[now,limit]);return r.rows.map(toUpload);
  }
  async listCompleteUploads(limit:number):Promise<UploadSessionRecord[]>{
    const r=await this.db().query(`${UPLOAD_SELECT} WHERE state='uploading' AND offset_bytes=expected_size ORDER BY updated_at LIMIT $1`,[limit]);return r.rows.map(toUpload);
  }


  // ---- file governance and retention
  async getFileGovernance(id:string):Promise<FileGovernance|undefined>{
    const r=await this.db().query(`SELECT f.legal_hold,f.retention_policy_id,
      EXISTS(SELECT 1 FROM file_versions iv WHERE iv.file_id=f.id AND iv.immutable_until>now()) AS has_immutable_versions,
      COALESCE(rp.name,'standard') AS policy_name,COALESCE(rp.trash_days,30) AS trash_days,
      COALESCE(rp.old_version_days,90) AS old_version_days,COALESCE(rp.min_versions_kept,1) AS min_versions_kept,
      COALESCE(rp.permanent_delete_admin_only,false) AS permanent_delete_admin_only
      FROM files f LEFT JOIN retention_policies rp ON rp.id=f.retention_policy_id WHERE f.id=$1`,[id]);
    const x=r.rows[0];if(!x)return undefined;
    return {legalHold:Boolean(x.legal_hold),hasImmutableVersions:Boolean(x.has_immutable_versions),retentionPolicyId:(x.retention_policy_id as string|null)??null,retentionPolicyName:str(x.policy_name),
      trashDays:Number(x.trash_days),oldVersionDays:Number(x.old_version_days),minVersionsKept:Number(x.min_versions_kept),
      permanentDeleteAdminOnly:Boolean(x.permanent_delete_admin_only)};
  }
  async setLegalHold(id:string,enabled:boolean,actorId:string,reason:string,at:number):Promise<void>{
    const r=await this.db().query(`UPDATE files SET legal_hold=$2,legal_hold_set_by=$3,legal_hold_set_at=to_timestamp($4::bigint/1000.0),legal_hold_reason=$5,updated_at=now() WHERE id=$1 AND status<>'purged'`,[id,enabled,actorId,at,enabled?reason:null]);
    if(r.rowCount!==1)throw new Error('file not found');
  }
  async setFileRetentionPolicy(id:string,policyId:string|null):Promise<void>{
    const r=await this.db().query('UPDATE files SET retention_policy_id=$2,updated_at=now() WHERE id=$1 AND status<>\'purged\'',[id,policyId]);
    if(r.rowCount!==1)throw new Error('file not found');
  }
  async listRetentionPolicies():Promise<RetentionPolicyRecord[]>{
    const r=await this.db().query('SELECT id,name,trash_days,old_version_days,min_versions_kept,permanent_delete_admin_only,is_default FROM retention_policies ORDER BY is_default DESC,name');
    return r.rows.map(x=>({id:str(x.id),name:str(x.name),trashDays:Number(x.trash_days),oldVersionDays:Number(x.old_version_days),
      minVersionsKept:Number(x.min_versions_kept),permanentDeleteAdminOnly:Boolean(x.permanent_delete_admin_only),isDefault:Boolean(x.is_default)}));
  }
  async upsertRetentionPolicy(p:RetentionPolicyRecord):Promise<void>{
    await this.transaction(async()=>{
      if(p.isDefault)await this.db().query('UPDATE retention_policies SET is_default=false WHERE is_default=true AND name<>$1',[p.name]);
      await this.db().query(`INSERT INTO retention_policies(name,trash_days,old_version_days,min_versions_kept,permanent_delete_admin_only,is_default)
        VALUES($1,$2,$3,$4,$5,$6)
        ON CONFLICT(name) DO UPDATE SET trash_days=EXCLUDED.trash_days,old_version_days=EXCLUDED.old_version_days,
          min_versions_kept=EXCLUDED.min_versions_kept,permanent_delete_admin_only=EXCLUDED.permanent_delete_admin_only,is_default=EXCLUDED.is_default`,
        [p.name,p.trashDays,p.oldVersionDays,p.minVersionsKept,p.permanentDeleteAdminOnly,p.isDefault]);
    });
  }
  async listPurgeableVersions(now:number,limit:number):Promise<string[]>{
    const r=await this.db().query(`WITH ranked AS (
      SELECT v.id,v.file_id,f.current_version_id,
        ROW_NUMBER() OVER(PARTITION BY v.file_id ORDER BY v.version_no DESC) AS rank,
        COALESCE(rp.old_version_days,90) AS old_days,COALESCE(rp.min_versions_kept,1) AS min_keep,
        COALESCE(rp.permanent_delete_admin_only,false) AS admin_only,f.legal_hold,
        v.created_at,v.immutable_until
      FROM file_versions v JOIN files f ON f.id=v.file_id LEFT JOIN retention_policies rp ON rp.id=f.retention_policy_id
      WHERE v.scan_state='clean'
    )
    SELECT id FROM ranked WHERE id<>current_version_id AND NOT legal_hold AND NOT admin_only AND rank>min_keep
      AND created_at<=to_timestamp($1::bigint/1000.0)-(old_days*interval '1 day')
      AND (immutable_until IS NULL OR immutable_until<=to_timestamp($1::bigint/1000.0))
    ORDER BY id LIMIT $2`,[now,limit]);return r.rows.map(x=>str(x.id));
  }
  async purgeVersion(id:string,allowAdminOnly=false):Promise<{blobKey:string;sizeBytes:bigint}|null>{
    return this.transaction(async()=>{
      const r=await this.db().query(`SELECT v.id,v.file_id,v.blob_key,v.size_bytes,v.scan_state,v.immutable_until,f.owner_id,f.current_version_id,f.legal_hold,
        COALESCE(rp.min_versions_kept,1) AS min_keep,COALESCE(rp.permanent_delete_admin_only,false) AS admin_only
        FROM file_versions v JOIN files f ON f.id=v.file_id LEFT JOIN retention_policies rp ON rp.id=f.retention_policy_id
        WHERE v.id=$1 AND (v.immutable_until IS NULL OR v.immutable_until<=now()) FOR UPDATE OF v,f`,[id]);
      const x=r.rows[0];if(!x)return null;
      if(Boolean(x.legal_hold)||str(x.current_version_id)===id)return null;
      if(Boolean(x.admin_only)&&!allowAdminOnly)return null;
      if(x.scan_state==='clean'){
        const count=await this.db().query("SELECT count(*)::int AS n FROM file_versions WHERE file_id=$1 AND scan_state='clean'",[x.file_id]);
        if(Number(count.rows[0]?.n??0)<=Number(x.min_keep))return null;
      }
      await this.db().query("UPDATE outbox SET processed_at=now(),locked_until=NULL WHERE topic='scan' AND payload->>'versionId'=$1",[id]);
      await this.db().query('DELETE FROM alerts WHERE file_version_id=$1',[id]);
      await this.db().query('DELETE FROM scan_jobs WHERE file_version_id=$1',[id]);
      await this.db().query('DELETE FROM file_versions WHERE id=$1',[id]);
      if(x.scan_state==='clean')await this.db().query('UPDATE user_usage SET used_bytes=GREATEST(0,used_bytes-$2::bigint),updated_at=now() WHERE user_id=$1',[x.owner_id,big(x.size_bytes).toString()]);
      return {blobKey:str(x.blob_key),sizeBytes:big(x.size_bytes)};
    });
  }


  async setVersionImmutableUntil(id:string,until:number|null):Promise<void>{
    const r=await this.db().query(
      "UPDATE file_versions SET immutable_until=CASE WHEN $2::bigint IS NULL THEN NULL ELSE to_timestamp($2::bigint/1000.0) END WHERE id=$1",
      [id,until],
    );
    if(r.rowCount!==1)throw new Error('version not found');
  }

}
