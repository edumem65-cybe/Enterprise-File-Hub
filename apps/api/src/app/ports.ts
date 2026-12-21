import type { UserScope } from '../policy/access-policy.ts';
import type { ContentPermission, UserRef } from '../policy/types.ts';
import type { Usage } from '../policy/quota.ts';
import type { QuotaProfile } from '../users/user-input.ts';
import type { Stage } from '../storage/paths.ts';
import type { UploadState } from '../upload/state-machine.ts';

export interface UserRecord extends UserRef {
  email: string;
  firstName: string;
  lastName: string;
  orgUnit: string;
  orgUnitId?: string;
  customRoleId?: string | null;
  customRoleName?: string | null;
  customDenyPermissions?: ContentPermission[];
  quotaBytes: bigint | null;
  maxFiles: number | null;
  passwordHash: string | null;
  mustChangePassword: boolean;
  failedLoginCount: number;
  lockedUntil: number | null;
  accountExpiresAt: number | null;
}

export interface FolderRecord {
  id: string;
  ownerId: string;
}

export interface UploadSessionRecord {
  id: string;
  userId: string;
  folderId: string;
  fileId: string | null; // set when uploading a new version of an existing file
  originalName: string;
  expectedSize: bigint;
  offset: bigint;
  state: UploadState;
  blobKey: string;
  finalizeKey: string | null;
  versionId: string | null;
  reservedFile: boolean;
  expiresAt: number;
}

export interface FileRecord {
  id: string;
  folderId: string;
  ownerId: string;
  name: string;
  status: 'pending' | 'active' | 'trashed';
  currentVersionId: string | null;
}

export type ScanState = 'quarantined' | 'scanning' | 'clean' | 'rejected' | 'failed';

export interface VersionRecord {
  id: string;
  fileId: string;
  versionNo: number;
  blobKey: string;
  sizeBytes: bigint;
  sha256: string;
  scanState: ScanState;
  rejectReason: string | null;
  createdBy: string;
  detectedMime?: string | null;
  createdAt?: number;
  immutableUntil?: number | null;
}

export interface AuditEvent {
  at: number;
  actorId: string | null;
  action: string;
  resourceType?: string;
  resourceId?: string;
  outcome: 'success' | 'denied' | 'error';
  metadata?: Record<string, string | number | boolean | null>;
}

export interface AlertEvent {
  kind: 'scan_infected' | 'scan_failed' | 'scan_limit';
  versionId: string;
  ownerId: string;
}

export interface ScanJob {
  versionId: string;
  attempt: number;
  delayMs: number;
}


export interface SessionRecord {
  id: string;
  userId: string;
  tokenHash: string;
  csrfSecret: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  revokedAt: number | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  deviceLabel?: string | null;
}

export interface PasswordResetRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: number;
  consumedAt: number | null;
  requestedIp: string | null;
  createdAt: number;
}

export interface OrgUnitRecord {
  id: string;
  name: string;
  parentId?: string | null;
}

export interface CustomRoleRecord { id: string; name: string; orgUnitId: string; baseRole: 'region_manager' | 'user'; permissions: ContentPermission[]; denyPermissions?: ContentPermission[]; }

export interface GroupRecord {
  id: string;
  name: string;
  orgUnit: string;
  orgUnitId?: string;
}

export interface QuotaProfileRecord {
  name: string;
  quotaBytes: bigint;
  maxFiles: number;
}

export interface FolderFull {
  id: string;
  parentId: string | null;
  ownerId: string;
  name: string;
  pathIds: string; // '/rootId/childId/'
}

export interface FileListItem {
  id: string;
  name: string;
  ownerId: string;
  folderId: string;
  status: FileRecord['status'];
  currentVersionId: string | null;
  sizeBytes: bigint | null;
  scanState: ScanState | null;
  versionCount: number;
  updatedAt: number;
}

export interface TrashItem {
  fileId: string;
  name: string;
  ownerId: string;
  trashedAt: number;
  sizeBytes: bigint;
  purgeAfter?: number;
  purgeEligible?: boolean;
  purgeBlockedBy?: string[];
}

export interface AccessRequestRecord {
  id: string;
  fileId: string;
  requesterId: string;
  ownerId: string;
  permissions: ContentPermission[];
  reason: string;
  status: 'pending' | 'approved' | 'denied' | 'cancelled';
  decidedBy: string | null;
  decidedAt: number | null;
  createdAt: number;
}

export interface PublicShareLinkRecord {
  id: string;
  fileId: string;
  versionId: string;
  tokenHash: string;
  passwordHash: string | null;
  expiresAt: number;
  revokedAt: number | null;
  createdBy: string;
  createdAt: number;
}

export interface ShareRecord {
  id: string;
  resourceType: 'file' | 'folder';
  resourceId: string;
  principalId: string;
  principalType?: 'user' | 'group';
  permissions: ContentPermission[];
  expiresAt: number | null;
  revokedAt: number | null;
  createdBy: string;
  createdAt: number;
}

export interface AuditRow {
  id: string;
  at: number;
  actorId: string | null;
  action: string;
  resourceType: string | null;
  resourceId: string | null;
  outcome: string;
  metadata: Record<string, unknown>;
}

export interface QuarantineItem {
  versionId: string;
  fileId: string;
  fileName: string;
  ownerId: string;
  scanState: ScanState;
  rejectReason: string | null;
  sizeBytes: bigint;
  detectedMime?: string | null;
}

export interface RetentionPolicyRecord {
  id?: string;
  name: string;
  trashDays: number;
  oldVersionDays: number;
  minVersionsKept: number;
  permanentDeleteAdminOnly: boolean;
  isDefault: boolean;
}

export interface FileGovernance {
  legalHold: boolean;
  hasImmutableVersions: boolean;
  retentionPolicyId: string | null;
  retentionPolicyName: string;
  trashDays: number;
  oldVersionDays: number;
  minVersionsKept: number;
  permanentDeleteAdminOnly: boolean;
}

export interface MetricsSnapshot {
  openUploads: number;
  queuedScanJobs: number;
  quarantinedVersions: number;
  rejectedVersions: number;
  failedVersions: number;
  activeUsers: number;
  activeFiles: number;
  usedBytes: bigint;
}

export interface DocumentTypeRecord {
  id: string; orgUnitId: string | null; code: string; name: string; description: string | null;
  numberingPrefix: string; numberingNext: number; numberingWidth: number; requiresReview: boolean;
  defaultValidityDays: number | null; isActive: boolean; createdBy: string | null;
}
export interface DocumentMetadataDefinitionRecord {
  id: string; documentTypeId: string; fieldKey: string; label: string;
  valueType: 'text' | 'number' | 'date' | 'boolean' | 'select' | 'multi_select';
  isRequired: boolean; isSearchable: boolean; options: string[]; sortOrder: number;
}
export interface DocumentTagRecord { id: string; orgUnitId: string | null; name: string; normalizedName: string; color: string; createdBy: string | null; }
export interface DocumentReviewRecord { id: string; fileId: string; versionId: string; requestedBy: string; status: 'pending' | 'approved' | 'rejected' | 'cancelled'; currentStep: number; submittedAt: number; completedAt: number | null; dueAt: number | null; }
export interface DocumentReviewStepRecord { id: string; reviewId: string; stepNo: number; reviewerId: string; decision: 'pending' | 'approved' | 'rejected' | 'skipped'; comment: string | null; decidedAt: number | null; }
export interface DocumentWorkflowEventRecord { id: string; reviewId: string; actorId: string | null; action: 'submitted' | 'approved' | 'rejected' | 'commented' | 'cancelled' | 'reassigned'; fromStatus: string | null; toStatus: string | null; comment: string | null; occurredAt: number; }
export interface DocumentCommentRecord { id: string; fileId: string; reviewId: string | null; authorId: string; body: string; createdAt: number; }
export interface DocumentSearchResult { file: FileListItem; documentTypeName: string | null; documentNumber: string | null; documentStatus: string; validUntil: number | null; snippet: string; tagNames: string[]; }
export interface SavedSearchRecord { id: string; ownerId: string; orgUnitId: string | null; name: string; querySpec: Record<string, unknown>; isShared: boolean; createdAt: number; updatedAt: number; }
export interface DocumentExtractionJobRecord { id: string; fileId: string; versionId: string; blobKey: string; detectedMime: string | null; attempts: number; }
export interface DocumentExpiryReminderRecord { id: string; email: string; fileName: string; fileId: string; validUntil: number; leadDays: number; attempts: number; }
export interface DocumentAISuggestionRecord { fileId: string; versionId: string; suggestedTypeId: string; confidence: number; explanation: string; model: string; createdAt: number; }
export interface DocumentReportRecord {
  generatedAt: number; from: number; to: number;
  totals: { activeDocuments: number; activeUsers: number; storageBytes: string; quotaBytes: string; quotaUsagePercent: number | null; uploads: number; downloads: number; shares: number; auditEvents: number; quarantinedVersions: number; reviewBacklog: number; expiringDocuments: number };
  byType: { label: string; count: number }[];
  byOrgUnit: { label: string; count: number }[];
  activity: { day: string; uploads: number; downloads: number; shares: number; events: number }[];
}

// Persistence port. The PostgreSQL adapter implements it; tests use the in-memory one.
export interface Repo {
  getUser(id: string): Promise<UserRecord | undefined>;
  findUserByEmail(email: string): Promise<UserRecord | undefined>;
  insertUser(u: UserRecord): Promise<void>;
  updateUser(u: UserRecord): Promise<void>;

  getUsage(userId: string): Promise<Usage>;
  reserveQuota(userId: string, bytes: bigint, files: 0 | 1): Promise<{ ok: true } | { ok: false; reason: 'quota_bytes_exceeded' | 'quota_files_exceeded' }>;
  releaseReservation(userId: string, bytes: bigint, files: 0 | 1): Promise<void>;
  commitReservation(userId: string, bytes: bigint, files: 0 | 1): Promise<void>;

  countOpenUploads(userId: string): Promise<number>;
  insertUpload(s: UploadSessionRecord): Promise<void>;
  getUpload(id: string): Promise<UploadSessionRecord | undefined>;
  updateUpload(s: UploadSessionRecord): Promise<void>;
  findUploadByVersion(versionId: string): Promise<UploadSessionRecord | undefined>;

  getFolder(id: string): Promise<FolderRecord | undefined>;
  folderPermissions(userId: string, folderId: string): Promise<ReadonlySet<ContentPermission>>;
  sharePermissions(userId: string, fileId: string): Promise<ReadonlySet<ContentPermission>>;

  insertFile(f: FileRecord): Promise<void>;
  getFile(id: string): Promise<FileRecord | undefined>;
  updateFile(f: FileRecord): Promise<void>;
  insertVersion(v: VersionRecord): Promise<void>;
  getVersion(id: string): Promise<VersionRecord | undefined>;
  updateVersion(v: VersionRecord): Promise<void>;
  nextVersionNo(fileId: string): Promise<number>;

  audit(e: AuditEvent): Promise<void>;
  alert(a: AlertEvent): Promise<void>;
  enqueueScan(job: ScanJob): Promise<void>;
  transaction<T>(fn: () => Promise<T>): Promise<T>;

  // sessions
  createSession(s: SessionRecord): Promise<void>;
  getSessionByTokenHash(hash: string): Promise<SessionRecord | undefined>;
  getSession(id: string): Promise<SessionRecord | undefined>;
  listSessions(userId: string): Promise<SessionRecord[]>;
  touchSession(id: string, at: number): Promise<void>;
  revokeSession(id: string, at: number): Promise<void>;
  revokeUserSessions(userId: string, exceptSessionId: string | null, at: number): Promise<void>;
  insertPasswordResetToken(token: PasswordResetRecord): Promise<void>;
  getPasswordResetToken(tokenHash: string, now: number): Promise<PasswordResetRecord | undefined>;
  consumePasswordResetToken(tokenHash: string, now: number): Promise<string | undefined>;

  // users, organisation, quota profiles
  listUsers(scope: UserScope, q: string | undefined, limit: number, offset: number): Promise<UserRecord[]>;
  listManagedUserIds(managerId: string): Promise<string[]>;
  listGroups(orgUnit: string): Promise<GroupRecord[]>;
  insertGroup(group: GroupRecord): Promise<void>;
  listGroupMemberIds(groupId: string): Promise<string[]>;
  setGroupMembers(groupId: string, userIds: string[]): Promise<void>;
  listCustomRoles(orgUnitId: string): Promise<CustomRoleRecord[]>;
  insertCustomRole(role: CustomRoleRecord, createdBy: string): Promise<void>;
  assignCustomRole(userId: string, roleId: string | null, assignedBy: string): Promise<void>;
  listOrgUnits(): Promise<OrgUnitRecord[]>;
  insertOrgUnit(o: OrgUnitRecord): Promise<void>;
  listQuotaProfiles(): Promise<QuotaProfileRecord[]>;
  upsertQuotaProfile(p: QuotaProfileRecord): Promise<void>;

  // document management catalog and workflow
  listDocumentTypes(orgUnitId: string | null): Promise<DocumentTypeRecord[]>;
  saveDocumentType(type: DocumentTypeRecord): Promise<void>;
  listDocumentMetadataDefinitions(documentTypeId: string): Promise<DocumentMetadataDefinitionRecord[]>;
  saveDocumentMetadataDefinition(definition: DocumentMetadataDefinitionRecord): Promise<void>;
  listDocumentTags(orgUnitId: string | null): Promise<DocumentTagRecord[]>;
  saveDocumentTag(tag: DocumentTagRecord): Promise<void>;
  setFileDocumentDetails(fileId: string, typeId: string | null, documentNumber: string | null, documentStatus: string, validUntil: number | null, metadata: Record<string, unknown>): Promise<void>;
  assignDocumentNumber(fileId: string, typeId: string): Promise<string>;
  attachFileDocumentTags(fileId: string, tagIds: string[], actorId: string): Promise<void>;
  listFileDocumentTags(fileId: string): Promise<DocumentTagRecord[]>;
  addDocumentComment(comment: DocumentCommentRecord): Promise<void>;
  listDocumentComments(fileId: string): Promise<DocumentCommentRecord[]>;
  listFileDocumentDetails(fileId: string): Promise<{ documentTypeId: string | null; documentNumber: string | null; documentStatus: string; validUntil: number | null; archivedAt: number | null; metadata: Record<string, unknown> } | undefined>;
  insertDocumentReview(review: DocumentReviewRecord, steps: DocumentReviewStepRecord[]): Promise<void>;
  getDocumentReview(id: string): Promise<DocumentReviewRecord | undefined>;
  listDocumentReviews(fileId: string, reviewerId: string | null): Promise<{ review: DocumentReviewRecord; steps: DocumentReviewStepRecord[]; events: DocumentWorkflowEventRecord[] }[]>;
  listAssignedDocumentReviews(reviewerId: string): Promise<{ review: DocumentReviewRecord; fileName: string; steps: DocumentReviewStepRecord[]; events: DocumentWorkflowEventRecord[] }[]>;
  reassignDocumentReviewStep(reviewId: string, stepNo: number, reviewerId: string, comment: string | null): Promise<boolean>;
  decideDocumentReviewStep(reviewId: string, reviewerId: string, decision: 'approved' | 'rejected', comment: string | null, at: number): Promise<boolean>;
  appendDocumentWorkflowEvent(event: DocumentWorkflowEventRecord): Promise<void>;
  listDocumentExpiry(ownerIds: string[] | null, before: number, after: number, limit: number): Promise<{ fileId: string; name: string; ownerId: string; validUntil: number }[]>;
  searchDocuments(ownerIds: string[] | null, query: string, filters: { typeId?: string; status?: string; tagId?: string; ownerId?: string; orgUnitId?: string; from?: number; to?: number; metadataKey?: string; metadataValue?: string }, limit: number): Promise<DocumentSearchResult[]>;
  saveSearch(search: SavedSearchRecord): Promise<void>;
  listSavedSearches(ownerId: string, orgUnitId: string | null): Promise<SavedSearchRecord[]>;
  claimDocumentExtractionJobs(limit: number, now: number, leaseMs: number): Promise<DocumentExtractionJobRecord[]>;
  completeDocumentExtractionJob(id: string, text: string, status: 'ready' | 'unsupported' | 'failed', error: string | null, now: number): Promise<void>;
  enqueueDocumentExpiryReminders(now: number): Promise<void>;
  claimDocumentExpiryReminders(limit: number, now: number, leaseMs: number): Promise<DocumentExpiryReminderRecord[]>;
  completeDocumentExpiryReminder(id: string, success: boolean, error: string | null, now: number): Promise<void>;
  getDocumentReport(ownerIds: string[] | null, filters: { from: number; to: number; orgUnitId?: string }, now: number): Promise<DocumentReportRecord>;
  expireDocuments(now: number): Promise<number>;
  saveDocumentAISuggestion(suggestion: DocumentAISuggestionRecord): Promise<void>;
  getDocumentAISuggestion(fileId: string): Promise<DocumentAISuggestionRecord | undefined>;

  // folders
  insertFolder(f: { id: string; parentId: string | null; ownerId: string; name: string }): Promise<void>;
  getFolderFull(id: string): Promise<FolderFull | undefined>;
  listChildFolders(parentId: string | null, ownerId: string): Promise<FolderFull[]>;
  renameFolder(id: string, name: string): Promise<void>;
  moveFolder(id: string, newParentId: string | null): Promise<void>;
  countFolderContents(id: string): Promise<number>;
  deleteFolder(id: string): Promise<void>;

  // files, versions, trash
  listFiles(folderId: string): Promise<FileListItem[]>;
  setFavorite(userId: string, fileId: string, enabled: boolean, at: number): Promise<void>;
  listFavorites(userId: string): Promise<FileListItem[]>;
  recordRecent(userId: string, fileId: string, at: number): Promise<void>;
  listRecent(userId: string, limit: number): Promise<FileListItem[]>;
  searchFiles(ownerIds: string[] | null, q: string, limit: number): Promise<FileListItem[]>;
  listSharedFiles(userId: string): Promise<FileListItem[]>;
  listSharedFolders(userId: string): Promise<FolderFull[]>;
  listVersions(fileId: string): Promise<VersionRecord[]>;
  trashFile(id: string, at: number): Promise<void>;
  restoreFile(id: string): Promise<void>;
  listTrash(ownerIds: string[] | null): Promise<TrashItem[]>;
  getTrashItem(fileId: string): Promise<TrashItem | undefined>;
  // Deletes rows, gives the quota back to whoever was charged, and returns the blob keys to remove from storage.
  purgeFile(id: string, allowAdminOnly?: boolean): Promise<{ blobKeys: string[] }>;
  getFileGovernance(id: string): Promise<FileGovernance | undefined>;
  setLegalHold(id: string, enabled: boolean, actorId: string, reason: string, at: number): Promise<void>;
  setFileRetentionPolicy(id: string, policyId: string | null): Promise<void>;
  listRetentionPolicies(): Promise<RetentionPolicyRecord[]>;
  upsertRetentionPolicy(p: RetentionPolicyRecord): Promise<void>;
  listPurgeableVersions(before: number, limit: number): Promise<string[]>;
  purgeVersion(id: string, allowAdminOnly?: boolean, now?: number): Promise<{ blobKey: string; sizeBytes: bigint } | null>;
  setVersionImmutableUntil(id: string, until: number | null): Promise<void>;
  listPurgeableTrash(trashedBefore: number, limit: number): Promise<string[]>;

  // shares
  insertShare(s: ShareRecord): Promise<void>;
  getShare(id: string): Promise<ShareRecord | undefined>;
  listShares(resourceType: 'file' | 'folder', resourceId: string): Promise<ShareRecord[]>;
  revokeShare(id: string, at: number): Promise<void>;
  insertPublicShareLink(link: PublicShareLinkRecord): Promise<void>;
  getPublicShareLinkByTokenHash(tokenHash: string): Promise<PublicShareLinkRecord | undefined>;
  listPublicShareLinks(fileId: string): Promise<PublicShareLinkRecord[]>;
  getPublicShareLink(id: string): Promise<PublicShareLinkRecord | undefined>;
  revokePublicShareLink(id: string, at: number): Promise<void>;
  insertAccessRequest(request: AccessRequestRecord): Promise<void>;
  getAccessRequest(id: string): Promise<AccessRequestRecord | undefined>;
  listAccessRequests(ownerIds: string[] | null, requesterId: string | null, limit: number): Promise<AccessRequestRecord[]>;
  decideAccessRequest(id: string, status: 'approved' | 'denied', decidedBy: string, at: number): Promise<boolean>;

  // audit, quarantine, metrics
  listAudit(actorIds: string[] | null, limit: number, beforeId: string | null): Promise<AuditRow[]>;
  listQuarantine(ownerIds: string[] | null, limit: number): Promise<QuarantineItem[]>;
  metrics(): Promise<MetricsSnapshot>;

  // queue and maintenance (a database-backed queue: claimed jobs are leased and re-appear if the worker dies)
  claimScanJobs(limit: number, now: number, leaseMs: number): Promise<{ id: string; job: ScanJob }[]>;
  completeScanJob(id: string): Promise<void>;
  listUploadsForUser(userId: string): Promise<UploadSessionRecord[]>;
  listExpiredUploads(now: number, limit: number): Promise<UploadSessionRecord[]>;
  listCompleteUploads(limit: number): Promise<UploadSessionRecord[]>;
}

export interface StoragePort {
  promote(from: Stage, to: Stage, key: string): Promise<void>;
  remove(stage: Stage, key: string): Promise<void>;
  // Atomic copy within one stage (used to restore an old version as a new one).
  copy(stage: Stage, fromKey: string, toKey: string): Promise<void>;
}

export interface Config {
  maxFileBytes: bigint;
  maxChunkBytes: bigint;
  maxConcurrentUploads: number;
  uploadTtlMs: number;
  blockedExtensions: ReadonlySet<string>;
  downloadSecret: string;
}

export interface Deps {
  repo: Repo;
  storage: StoragePort;
  config: Config;
  quotaProfiles: ReadonlyMap<string, QuotaProfile>;
  now: () => number;
  newId: () => string;
}
