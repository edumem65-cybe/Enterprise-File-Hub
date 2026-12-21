import type { FileListItem, FolderFull, ShareRecord, UserRecord, VersionRecord } from '../app/ports.ts';
import type { Usage } from '../policy/quota.ts';

// Records never leave the server as they are: password hashes, blob keys and lockout counters stay inside.
export function userDto(u: UserRecord) {
  return {
    id: u.id, role: u.role, managedBy: u.managedBy, status: u.status, email: u.email, firstName: u.firstName, lastName: u.lastName,
    orgUnit: u.orgUnit, customRoleId: u.customRoleId ?? null, customRoleName: u.customRoleName ?? null, quotaBytes: u.quotaBytes, maxFiles: u.maxFiles, mustChangePassword: u.mustChangePassword, locked: u.lockedUntil !== null && u.lockedUntil > Date.now(),
  };
}

export function usageDto(u: Usage) {
  return { usedBytes: u.usedBytes, reservedBytes: u.reservedBytes, fileCount: u.fileCount, reservedFiles: u.reservedFiles };
}

export const folderDto = (f: FolderFull) => ({ id: f.id, parentId: f.parentId, ownerId: f.ownerId, name: f.name });

export const fileDto = (f: FileListItem) => ({
  id: f.id, name: f.name, ownerId: f.ownerId, folderId: f.folderId, sizeBytes: f.sizeBytes, scanState: f.scanState,
  versionCount: f.versionCount, currentVersionId: f.currentVersionId, updatedAt: f.updatedAt,
});

export const versionDto = (v: VersionRecord, currentVersionId: string | null) => ({
  id: v.id, versionNo: v.versionNo, sizeBytes: v.sizeBytes, sha256: v.sha256, detectedMime: v.detectedMime ?? null, immutableUntil: v.immutableUntil ?? null, scanState: v.scanState, rejectReason: v.rejectReason, createdBy: v.createdBy,
  current: v.id === currentVersionId,
});

export const shareDto = (s: ShareRecord) => ({ id: s.id, principalId: s.principalId, principalType: s.principalType ?? 'user', permissions: s.permissions, expiresAt: s.expiresAt, createdAt: s.createdAt });
