import { createHash, randomBytes } from 'node:crypto';
import { hashPassword } from '../auth/password.ts';
import { decideContentAccess, isInUserScope, canShareWith } from '../policy/access-policy.ts';
import { sanitizeFileName } from '../policy/file-policy.ts';
import type { ContentPermission } from '../policy/types.ts';
import { newBlobKey, STAGES } from '../storage/paths.ts';
import type {
  AuditRow,
  AccessRequestRecord,
  Deps,
  FileListItem,
  FileRecord,
  FolderFull,
  QuarantineItem,
  PublicShareLinkRecord,
  ShareRecord,
  TrashItem,
  UploadSessionRecord,
  UserRecord,
  VersionRecord,
  RetentionPolicyRecord,
} from './ports.ts';
import { activeActor, fail } from './use-cases.ts';
import type { Result } from './use-cases.ts';

// ---------------------------------------------------------------- helpers

function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string }).code === '23505';
}

// Who the actor may look at: everyone (super admin), themselves and the users they manage, or only themselves.
export async function scopeOwnerIds(deps: Deps, actor: UserRecord): Promise<string[] | null> {
  if (actor.role === 'super_admin') return null;
  if (actor.role === 'region_manager') return [actor.id, ...(await deps.repo.listManagedUserIds(actor.id))];
  return [actor.id];
}

async function folderAccess(deps: Deps, actor: UserRecord, folderId: string, permission: ContentPermission): Promise<{ folder: FolderFull; owner: UserRecord; admin: boolean } | undefined> {
  const folder = await deps.repo.getFolderFull(folderId);
  const owner = folder === undefined ? undefined : await deps.repo.getUser(folder.ownerId);
  if (folder === undefined || owner === undefined) return undefined;
  const d = decideContentAccess({ actor, owner, permission, aclPermissions: await deps.repo.folderPermissions(actor.id, folderId) });
  return d.allowed ? { folder, owner, admin: d.via === 'admin_scope' } : undefined;
}

async function fileAccess(deps: Deps, actor: UserRecord, fileId: string, permission: ContentPermission): Promise<{ file: FileRecord; owner: UserRecord; admin: boolean } | undefined> {
  const file = await deps.repo.getFile(fileId);
  const owner = file === undefined ? undefined : await deps.repo.getUser(file.ownerId);
  if (file === undefined || owner === undefined) return undefined;
  const d = decideContentAccess({
    actor,
    owner,
    permission,
    aclPermissions: await deps.repo.folderPermissions(actor.id, file.folderId),
    sharePermissions: await deps.repo.sharePermissions(actor.id, file.id),
  });
  return d.allowed ? { file, owner, admin: d.audit } : undefined;
}

async function auditAdmin(deps: Deps, actor: UserRecord, admin: boolean, resourceType: string, resourceId: string): Promise<void> {
  if (admin) await deps.repo.audit({ at: deps.now(), actorId: actor.id, action: 'admin_content_access', resourceType, resourceId, outcome: 'success' });
}

function sameName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

// ---------------------------------------------------------------- folders

export interface BrowseResult {
  folder: FolderFull | null;
  breadcrumb: { id: string; name: string }[];
  folders: FolderFull[];
  files: FileListItem[];
}

// folderId = null lists the root folders of `ownerId` (default: the actor). A manager may list a user's roots.
export async function browse(deps: Deps, actorId: string, folderId: string | null, ownerId?: string): Promise<Result<BrowseResult>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  if (folderId === null) {
    const target = ownerId === undefined ? actor : await deps.repo.getUser(ownerId);
    if (target === undefined) return fail('not_found');
    if (target.id !== actor.id) {
      if (!isInUserScope(actor, target)) return fail('not_found');
      await deps.repo.audit({ at: deps.now(), actorId, action: 'admin_content_access', resourceType: 'user', resourceId: target.id, outcome: 'success' });
    }
    return { ok: true, value: { folder: null, breadcrumb: [], folders: await deps.repo.listChildFolders(null, target.id), files: [] } };
  }
  const acc = await folderAccess(deps, actor, folderId, 'VIEW');
  if (acc === undefined) return fail('not_found');
  await auditAdmin(deps, actor, acc.admin, 'folder', folderId);
  const crumbs: { id: string; name: string }[] = [];
  for (const id of acc.folder.pathIds.split('/').filter(Boolean)) {
    const f = await deps.repo.getFolderFull(id);
    if (f !== undefined) crumbs.push({ id: f.id, name: f.name });
  }
  return {
    ok: true,
    value: {
      folder: acc.folder,
      breadcrumb: crumbs,
      folders: await deps.repo.listChildFolders(folderId, acc.folder.ownerId),
      files: await deps.repo.listFiles(folderId),
    },
  };
}

export async function createFolder(deps: Deps, actorId: string, parentId: string | null, rawName: string): Promise<Result<{ folderId: string }>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const name = sanitizeFileName(rawName);
  if (name === null) return fail('invalid_name');
  let ownerId = actor.id;
  if (parentId !== null) {
    const acc = await folderAccess(deps, actor, parentId, 'UPLOAD');
    if (acc === undefined) return fail('not_found');
    ownerId = acc.owner.id; // one owner per tree, so quota and visibility stay simple
  }
  const siblings = await deps.repo.listChildFolders(parentId, ownerId);
  if (siblings.some((f) => sameName(f.name, name))) return fail('name_taken');
  const id = deps.newId();
  try {
    await deps.repo.insertFolder({ id, parentId, ownerId, name });
  } catch (err) {
    if (isUniqueViolation(err)) return fail('name_taken');
    throw err;
  }
  await deps.repo.audit({ at: deps.now(), actorId, action: 'folder.create', resourceType: 'folder', resourceId: id, outcome: 'success' });
  return { ok: true, value: { folderId: id } };
}

export async function renameFolder(deps: Deps, actorId: string, folderId: string, rawName: string): Promise<Result<null>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const name = sanitizeFileName(rawName);
  if (name === null) return fail('invalid_name');
  const acc = await folderAccess(deps, actor, folderId, 'EDIT_METADATA');
  if (acc === undefined) return fail('not_found');
  const siblings = await deps.repo.listChildFolders(acc.folder.parentId, acc.folder.ownerId);
  if (siblings.some((f) => f.id !== folderId && sameName(f.name, name))) return fail('name_taken');
  try {
    await deps.repo.renameFolder(folderId, name);
  } catch (err) {
    if (isUniqueViolation(err)) return fail('name_taken');
    throw err;
  }
  await deps.repo.audit({ at: deps.now(), actorId, action: 'folder.rename', resourceType: 'folder', resourceId: folderId, outcome: 'success' });
  return { ok: true, value: null };
}

export async function moveFolder(deps: Deps, actorId: string, folderId: string, newParentId: string | null): Promise<Result<null>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const acc = await folderAccess(deps, actor, folderId, 'EDIT_METADATA');
  if (acc === undefined) return fail('not_found');
  if (newParentId !== null) {
    const target = await folderAccess(deps, actor, newParentId, 'UPLOAD');
    if (target === undefined) return fail('not_found');
    if (target.folder.ownerId !== acc.folder.ownerId) return fail('cross_owner_move');
    if (newParentId === folderId || target.folder.pathIds.startsWith(acc.folder.pathIds)) return fail('invalid_target'); // into itself or a descendant
  } else if (acc.folder.ownerId !== actor.id) {
    return fail('cross_owner_move');
  }
  const siblings = await deps.repo.listChildFolders(newParentId, acc.folder.ownerId);
  if (siblings.some((f) => f.id !== folderId && sameName(f.name, acc.folder.name))) return fail('name_taken');
  await deps.repo.moveFolder(folderId, newParentId);
  await deps.repo.audit({ at: deps.now(), actorId, action: 'folder.move', resourceType: 'folder', resourceId: folderId, outcome: 'success' });
  return { ok: true, value: null };
}

export async function deleteFolder(deps: Deps, actorId: string, folderId: string): Promise<Result<null>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const acc = await folderAccess(deps, actor, folderId, 'DELETE');
  if (acc === undefined) return fail('not_found');
  if ((await deps.repo.countFolderContents(folderId)) > 0) return fail('not_empty'); // empty folders only; files go to the trash first
  await deps.repo.deleteFolder(folderId);
  await deps.repo.audit({ at: deps.now(), actorId, action: 'folder.delete', resourceType: 'folder', resourceId: folderId, outcome: 'success' });
  return { ok: true, value: null };
}

// ---------------------------------------------------------------- files

export async function renameFile(deps: Deps, actorId: string, fileId: string, rawName: string): Promise<Result<null>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const name = sanitizeFileName(rawName);
  if (name === null) return fail('invalid_name');
  const acc = await fileAccess(deps, actor, fileId, 'EDIT_METADATA');
  if (acc === undefined || acc.file.status !== 'active') return fail('not_found');
  const siblings = await deps.repo.listFiles(acc.file.folderId);
  if (siblings.some((f) => f.id !== fileId && sameName(f.name, name))) return fail('name_taken');
  try {
    await deps.repo.updateFile({ ...acc.file, name });
  } catch (err) {
    if (isUniqueViolation(err)) return fail('name_taken');
    throw err;
  }
  await deps.repo.audit({ at: deps.now(), actorId, action: 'file.rename', resourceType: 'file', resourceId: fileId, outcome: 'success' });
  return { ok: true, value: null };
}

export async function copyFile(deps: Deps, actorId: string, fileId: string, targetFolderId: string | null, requestedName?: string): Promise<Result<{ fileId: string }>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const source = await fileAccess(deps, actor, fileId, 'DOWNLOAD');
  if (source === undefined || source.file.status !== 'active' || source.file.currentVersionId === null) return fail('not_found');
  const version = await deps.repo.getVersion(source.file.currentVersionId);
  if (version === undefined || version.scanState !== 'clean') return fail('not_available');
  const destinationId = targetFolderId ?? source.file.folderId;
  const target = await folderAccess(deps, actor, destinationId, 'UPLOAD');
  if (target === undefined) return fail('not_found');
  const owner = target.owner;
  const targetAdmin = target.admin;
  const base = requestedName ?? source.file.name.replace(/(\.[^.]+)?$/, ' - کپی$1');
  let name: string = sanitizeFileName(base) ?? '';
  if (name === '') return fail('invalid_name');
  let suffix = 2;
  while ((await deps.repo.listFiles(destinationId)).some((item) => sameName(item.name, name))) {
    name = sanitizeFileName(base.replace(/(\.[^.]+)?$/, ` - ${suffix++}$1`)) ?? base;
    if (suffix > 100) return fail('name_taken');
  }
  const reserved = await deps.repo.reserveQuota(owner.id, version.sizeBytes, 1);
  if (!reserved.ok) return fail(reserved.reason);
  const newFileId = deps.newId();
  const newVersionId = deps.newId();
  const blobKey = newBlobKey();
  try {
    await deps.storage.copy('blobs', version.blobKey, blobKey);
    await deps.repo.transaction(async () => {
      await deps.repo.insertFile({ id: newFileId, folderId: destinationId, ownerId: owner.id, name, status: 'active', currentVersionId: newVersionId });
      await deps.repo.insertVersion({ ...version, id: newVersionId, fileId: newFileId, versionNo: 1, blobKey, createdBy: actorId, createdAt: deps.now(), immutableUntil: null });
      await deps.repo.commitReservation(owner.id, version.sizeBytes, 1);
    });
  } catch (error) {
    await deps.storage.remove('blobs', blobKey).catch(() => undefined);
    await deps.repo.releaseReservation(owner.id, version.sizeBytes, 1);
    throw error;
  }
  await auditAdmin(deps, actor, source.admin, 'file', fileId);
  if (targetAdmin) await auditAdmin(deps, actor, true, 'folder', destinationId);
  await deps.repo.audit({ at: deps.now(), actorId, action: 'file.copy', resourceType: 'file', resourceId: newFileId, outcome: 'success', metadata: { sourceFileId: fileId, targetFolderId: destinationId } });
  return { ok: true, value: { fileId: newFileId } };
}

export async function copyFolder(deps: Deps, actorId: string, folderId: string, targetFolderId: string | null): Promise<Result<{ folderId: string }>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const source = await folderAccess(deps, actor, folderId, 'VIEW');
  if (source === undefined) return fail('not_found');
  let targetOwner = actor;
  let targetAdmin = false;
  if (targetFolderId !== null) {
    const target = await folderAccess(deps, actor, targetFolderId, 'UPLOAD');
    if (target === undefined) return fail('not_found');
    targetOwner = target.owner;
    targetAdmin = target.admin;
  }
  type Plan = { folder: FolderFull; files: FileListItem[]; children: Plan[] };
  let count = 0;
  const inspect = async (id: string): Promise<Plan | null> => {
    const access = await folderAccess(deps, actor, id, 'VIEW');
    if (access === undefined || access.folder.ownerId !== source.folder.ownerId) return null;
    const files = await deps.repo.listFiles(id);
    const children = await deps.repo.listChildFolders(id, source.folder.ownerId);
    count += 1 + files.length + children.length;
    if (count > 500) return null;
    for (const file of files) {
      const fileAccessResult = await fileAccess(deps, actor, file.id, 'DOWNLOAD');
      if (fileAccessResult === undefined || fileAccessResult.file.status !== 'active' || file.currentVersionId === null) return null;
      const version = await deps.repo.getVersion(file.currentVersionId);
      if (version === undefined || version.scanState !== 'clean') return null;
    }
    const nested: Plan[] = [];
    for (const child of children) {
      const plan = await inspect(child.id);
      if (plan === null) return null;
      nested.push(plan);
    }
    return { folder: access.folder, files, children: nested };
  };
  const plan = await inspect(folderId);
  if (plan === null) return fail(count > 500 ? 'copy_too_large' : 'not_found');
  const siblings = await deps.repo.listChildFolders(targetFolderId, targetOwner.id);
  const base = sanitizeFileName(`${source.folder.name} - کپی`);
  if (base === null) return fail('invalid_name');
  let rootName = base;
  let suffix = 2;
  while (siblings.some((item) => sameName(item.name, rootName))) {
    rootName = sanitizeFileName(`${base} - ${suffix++}`) ?? base;
    if (suffix > 100) return fail('name_taken');
  }
  let createdRootId = '';
  const copiedBlobKeys: string[] = [];
  try {
    await deps.repo.transaction(async () => {
      const root = await createFolder(deps, actorId, targetFolderId, rootName);
      if (!root.ok) throw new Error(`copy_folder:${root.code}`);
      createdRootId = root.value.folderId;
      const duplicate = async (node: Plan, destinationId: string): Promise<void> => {
        for (const file of node.files) {
          const copied = await copyFile(deps, actorId, file.id, destinationId, file.name);
          if (!copied.ok) throw new Error(`copy_folder:${copied.code}`);
          const copiedFile = await deps.repo.getFile(copied.value.fileId);
          const copiedVersion = copiedFile?.currentVersionId ? await deps.repo.getVersion(copiedFile.currentVersionId) : undefined;
          if (copiedVersion === undefined) throw new Error('copy_folder:copy_failed');
          copiedBlobKeys.push(copiedVersion.blobKey);
        }
        for (const child of node.children) {
          const childFolder = await createFolder(deps, actorId, destinationId, child.folder.name);
          if (!childFolder.ok) throw new Error(`copy_folder:${childFolder.code}`);
          await duplicate(child, childFolder.value.folderId);
        }
      };
      await duplicate(plan, createdRootId);
    });
  } catch (error) {
    await Promise.all(copiedBlobKeys.map((key) => deps.storage.remove('blobs', key).catch(() => undefined)));
    const message = error instanceof Error ? error.message : '';
    if (message.startsWith('copy_folder:')) return fail(message.slice('copy_folder:'.length));
    throw error;
  }
  await auditAdmin(deps, actor, source.admin, 'folder', folderId);
  if (targetAdmin && targetFolderId !== null) await auditAdmin(deps, actor, true, 'folder', targetFolderId);
  await deps.repo.audit({ at: deps.now(), actorId, action: 'folder.copy', resourceType: 'folder', resourceId: createdRootId, outcome: 'success', metadata: { sourceFolderId: folderId, targetFolderId } });
  return { ok: true, value: { folderId: createdRootId } };
}

export async function moveFile(deps: Deps, actorId: string, fileId: string, targetFolderId: string): Promise<Result<null>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const source = await fileAccess(deps, actor, fileId, 'EDIT_METADATA');
  if (source === undefined || source.file.status !== 'active') return fail('not_found');
  const target = await folderAccess(deps, actor, targetFolderId, 'UPLOAD');
  if (target === undefined) return fail('not_found');
  if (target.owner.id !== source.owner.id) return fail('cross_owner_move');
  if (targetFolderId === source.file.folderId) return { ok: true, value: null };
  const siblings = await deps.repo.listFiles(targetFolderId);
  if (siblings.some((file) => sameName(file.name, source.file.name))) return fail('name_taken');
  try {
    await deps.repo.updateFile({ ...source.file, folderId: targetFolderId });
  } catch (err) {
    if (isUniqueViolation(err)) return fail('name_taken');
    throw err;
  }
  await auditAdmin(deps, actor, source.admin, 'file', fileId);
  await auditAdmin(deps, actor, target.admin, 'folder', targetFolderId);
  await deps.repo.audit({ at: deps.now(), actorId, action: 'file.move', resourceType: 'file', resourceId: fileId, outcome: 'success', metadata: { fromFolderId: source.file.folderId, toFolderId: targetFolderId } });
  return { ok: true, value: null };
}

export async function trashFile(deps: Deps, actorId: string, fileId: string): Promise<Result<null>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const acc = await fileAccess(deps, actor, fileId, 'DELETE');
  if (acc === undefined || acc.file.status !== 'active') return fail('not_found');
  await auditAdmin(deps, actor, acc.admin, 'file', fileId);
  await deps.repo.trashFile(fileId, deps.now());
  await deps.repo.audit({ at: deps.now(), actorId, action: 'file.trash', resourceType: 'file', resourceId: fileId, outcome: 'success' });
  return { ok: true, value: null };
}

export async function restoreFile(deps: Deps, actorId: string, fileId: string): Promise<Result<null>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const acc = await fileAccess(deps, actor, fileId, 'DELETE');
  if (acc === undefined || acc.file.status !== 'trashed') return fail('not_found');
  const siblings = await deps.repo.listFiles(acc.file.folderId);
  if (siblings.some((f) => sameName(f.name, acc.file.name))) return fail('name_taken'); // someone created a file with this name meanwhile
  try {
    await deps.repo.restoreFile(fileId);
  } catch (err) {
    if (isUniqueViolation(err)) return fail('name_taken');
    throw err;
  }
  await deps.repo.audit({ at: deps.now(), actorId, action: 'file.restore', resourceType: 'file', resourceId: fileId, outcome: 'success' });
  return { ok: true, value: null };
}

// Permanent deletion: rows go first (in one transaction, which also returns the quota), then the bytes.
// A crash in between leaves orphan blobs, which the reconcile job removes; it never leaves rows without bytes.
export async function purgeFile(deps: Deps, actorId: string | null, fileId: string, reason: string): Promise<Result<null>> {
  const file = await deps.repo.getFile(fileId);
  if (file === undefined || file.status !== 'trashed') return fail('not_found');
  if (actorId !== null) {
    const actor = await activeActor(deps, actorId);
    if (actor === undefined) return fail('unauthorized');
    const acc = await fileAccess(deps, actor, fileId, 'DELETE');
    if (acc === undefined) return fail('not_found');
    await auditAdmin(deps, actor, acc.admin, 'file', fileId);
  }
  const governance = await deps.repo.getFileGovernance(fileId);
  if (governance === undefined) return fail('not_found');
  if (governance.legalHold) return fail('legal_hold');
  const trashItem = await deps.repo.getTrashItem(fileId);
  if (trashItem === undefined) return fail('not_found');
  if (deps.now() < trashItem.trashedAt + governance.trashDays * 86_400_000) return fail('retention_period_active');
  if (governance.hasImmutableVersions || (await deps.repo.listVersions(fileId)).some(v => v.immutableUntil !== null && v.immutableUntil !== undefined && v.immutableUntil > deps.now())) return fail('immutable_retention');
  const actor = actorId === null ? undefined : await deps.repo.getUser(actorId);
  if (governance.permanentDeleteAdminOnly && actor?.role !== 'super_admin') return fail('admin_required');
  if (governance.permanentDeleteAdminOnly && reason.trim().length < 5) return fail('purge_reason_required');
  const { blobKeys } = await deps.repo.purgeFile(fileId, actor?.role === 'super_admin');
  for (const key of blobKeys) for (const stage of STAGES) await deps.storage.remove(stage, key);
  await deps.repo.audit({ at: deps.now(), actorId, action: 'file.purge', resourceType: 'file', resourceId: fileId, outcome: 'success', metadata: { reason, versions: blobKeys.length } });
  return { ok: true, value: null };
}

export interface PurgeTrashBatchResult { purged: string[]; failed: Array<{ fileId: string; code: string }>; }

export async function purgeTrashBatch(deps: Deps, actorId: string, fileIds: string[], reason: string): Promise<Result<PurgeTrashBatchResult>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const ids = [...new Set(fileIds)];
  const auditReason = reason.trim();
  if (ids.length === 0 || ids.length > 100 || ids.some((id) => typeof id !== 'string' || id.length > 128)) return fail('invalid_selection');
  if (auditReason.length < 5) return fail('purge_reason_required');
  if (auditReason.length > 500) return fail('invalid_reason');
  const purged: string[] = [];
  const failed: Array<{ fileId: string; code: string }> = [];
  for (const fileId of ids) {
    const result = await purgeFile(deps, actorId, fileId, auditReason);
    if (result.ok) purged.push(fileId);
    else failed.push({ fileId, code: result.code });
  }
  await deps.repo.audit({ at: deps.now(), actorId, action: 'trash.purge_batch', resourceType: 'file', outcome: failed.length === 0 ? 'success' : 'error', metadata: { requested: ids.length, purged: purged.length, failed: failed.length } });
  return { ok: true, value: { purged, failed } };
}

export interface RestoreTrashBatchResult { restored: string[]; failed: Array<{ fileId: string; code: string }>; }

export async function restoreTrashBatch(deps: Deps, actorId: string, fileIds: string[]): Promise<Result<RestoreTrashBatchResult>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const ids = [...new Set(fileIds)];
  if (ids.length === 0 || ids.length > 100 || ids.some((id) => typeof id !== 'string' || id.length > 128)) return fail('invalid_selection');
  const restored: string[] = [];
  const failed: Array<{ fileId: string; code: string }> = [];
  for (const fileId of ids) {
    const result = await restoreFile(deps, actorId, fileId);
    if (result.ok) restored.push(fileId);
    else failed.push({ fileId, code: result.code });
  }
  await deps.repo.audit({ at: deps.now(), actorId, action: 'trash.restore_batch', resourceType: 'file', outcome: failed.length === 0 ? 'success' : 'error' });
  return { ok: true, value: { restored, failed } };
}

export async function listTrash(deps: Deps, actorId: string): Promise<Result<TrashItem[]>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const now = deps.now();
  const items = await deps.repo.listTrash(await scopeOwnerIds(deps, actor));
  const enriched = await Promise.all(items.map(async (item) => {
    const governance = await deps.repo.getFileGovernance(item.fileId);
    const blocked: string[] = [];
    const purgeAfter = item.trashedAt + (governance?.trashDays ?? 30) * 86_400_000;
    if (governance === undefined) blocked.push('policy_unavailable');
    else {
      if (now < purgeAfter) blocked.push('retention_period_active');
      if (governance.legalHold) blocked.push('legal_hold');
      if (governance.hasImmutableVersions || (await deps.repo.listVersions(item.fileId)).some((v) => v.immutableUntil !== null && v.immutableUntil !== undefined && v.immutableUntil > now)) blocked.push('immutable_retention');
      if (governance.permanentDeleteAdminOnly && actor.role !== 'super_admin') blocked.push('admin_required');
    }
    return { ...item, purgeAfter, purgeEligible: blocked.length === 0, purgeBlockedBy: blocked };
  }));
  return { ok: true, value: enriched };
}

export async function listSharedFolders(deps: Deps, actorId: string): Promise<Result<FolderFull[]>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const candidates = await deps.repo.listSharedFolders(actorId);
  const allowed: FolderFull[] = [];
  for (const folder of candidates) {
    if (await folderAccess(deps, actor, folder.id, 'VIEW') !== undefined || await folderAccess(deps, actor, folder.id, 'UPLOAD') !== undefined) allowed.push(folder);
  }
  return { ok: true, value: allowed };
}

export async function listSharedFiles(deps: Deps, actorId: string): Promise<Result<FileListItem[]>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const candidates = await deps.repo.listSharedFiles(actorId);
  const allowed: FileListItem[] = [];
  for (const item of candidates) {
    const access = await fileAccess(deps, actor, item.id, 'VIEW');
    if (access !== undefined) allowed.push(item);
  }
  return { ok: true, value: allowed };
}

export async function searchFiles(deps: Deps, actorId: string, q: string): Promise<Result<FileListItem[]>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  if (q.trim().length < 2) return fail('query_too_short');
  return { ok: true, value: await deps.repo.searchFiles(await scopeOwnerIds(deps, actor), q.trim(), 50) };
}

// ---------------------------------------------------------------- versions

export interface AuthorizedVersionPair { left: VersionRecord; right: VersionRecord; }

export async function authorizedVersionPair(deps: Deps, actorId: string, fileId: string, leftId: string, rightId: string): Promise<Result<AuthorizedVersionPair>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  if (leftId === rightId) return fail('same_version');
  const acc = await fileAccess(deps, actor, fileId, 'VIEW');
  if (acc === undefined || acc.file.status !== 'active') return fail('not_found');
  const [left, right] = await Promise.all([deps.repo.getVersion(leftId), deps.repo.getVersion(rightId)]);
  if (left === undefined || right === undefined || left.fileId !== fileId || right.fileId !== fileId) return fail('not_found');
  if (left.scanState !== 'clean' || right.scanState !== 'clean') return fail('not_available');
  const allowed = new Set(['text/plain', 'text/csv', 'application/json']);
  const leftMime = (left.detectedMime ?? '').split(';')[0]!.trim().toLowerCase();
  const rightMime = (right.detectedMime ?? '').split(';')[0]!.trim().toLowerCase();
  if (!allowed.has(leftMime) || leftMime !== rightMime) return fail('comparison_not_supported');
  if (left.sizeBytes > 262144n || right.sizeBytes > 262144n) return fail('comparison_too_large');
  await auditAdmin(deps, actor, acc.admin, 'file', fileId);
  await deps.repo.audit({ at: deps.now(), actorId, action: 'version.compare', resourceType: 'file', resourceId: fileId, outcome: 'success', metadata: { leftVersion: left.versionNo, rightVersion: right.versionNo } });
  return { ok: true, value: { left, right } };
}

export interface DownloadBundleEntry { fileName: string; blobKey: string; sizeBytes: bigint; versionId: string; fileId: string; }

export async function authorizedVersionBundle(deps: Deps, actorId: string, fileId: string, versionIds: string[]): Promise<Result<DownloadBundleEntry[]>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const acc = await fileAccess(deps, actor, fileId, 'DOWNLOAD');
  if (acc === undefined || acc.file.status !== 'active') return fail('not_found');
  const uniqueIds = [...new Set(versionIds)];
  if (uniqueIds.length === 0 || uniqueIds.length > 50 || uniqueIds.some((id) => typeof id !== 'string' || id.length > 128)) return fail('invalid_selection');
  const entries: DownloadBundleEntry[] = [];
  let total = 0n;
  for (const versionId of uniqueIds) {
    const version = await deps.repo.getVersion(versionId);
    if (version === undefined || version.fileId !== fileId) return fail('not_found');
    if (version.scanState !== 'clean') return fail('not_available');
    total += version.sizeBytes;
    if (total > 4_000_000_000n) return fail('bundle_too_large');
    const fileName = acc.file.name.replace(/(\.[^.]+)?$/, `-v${version.versionNo}$1`);
    entries.push({ fileName, blobKey: version.blobKey, sizeBytes: version.sizeBytes, versionId: version.id, fileId });
    await deps.repo.audit({ at: deps.now(), actorId, action: 'download.version_bundle_authorized', resourceType: 'version', resourceId: version.id, outcome: 'success' });
  }
  await auditAdmin(deps, actor, acc.admin, 'file', fileId);
  await deps.repo.recordRecent(actorId, fileId, deps.now());
  return { ok: true, value: entries };
}

export async function authorizedDownloadBundle(deps: Deps, actorId: string, fileIds: string[]): Promise<Result<DownloadBundleEntry[]>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const uniqueIds = [...new Set(fileIds)];
  if (uniqueIds.length === 0 || uniqueIds.length > 50) return fail('invalid_selection');
  const entries: DownloadBundleEntry[] = [];
  let total = 0n;
  for (const fileId of uniqueIds) {
    const acc = await fileAccess(deps, actor, fileId, 'DOWNLOAD');
    if (acc === undefined || acc.file.status !== 'active' || acc.file.currentVersionId === null) return fail('not_found');
    const version = await deps.repo.getVersion(acc.file.currentVersionId);
    if (version === undefined || version.fileId !== fileId || version.scanState !== 'clean') return fail('not_available');
    total += version.sizeBytes;
    if (total > 4_000_000_000n) return fail('bundle_too_large');
    entries.push({ fileName: acc.file.name, blobKey: version.blobKey, sizeBytes: version.sizeBytes, versionId: version.id, fileId });
    await auditAdmin(deps, actor, acc.admin, 'file', fileId);
    await deps.repo.recordRecent(actorId, fileId, deps.now());
    await deps.repo.audit({ at: deps.now(), actorId, action: 'download.bundle_authorized', resourceType: 'file', resourceId: fileId, outcome: 'success' });
  }
  return { ok: true, value: entries };
}

export async function listFavorites(deps: Deps, actorId: string): Promise<Result<FileListItem[]>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const rows = await deps.repo.listFavorites(actorId);
  const visible: FileListItem[] = [];
  for (const row of rows) {
    const acc = await fileAccess(deps, actor, row.id, 'VIEW');
    if (acc?.file.status === 'active') visible.push(row);
  }
  return { ok: true, value: visible };
}

export async function setFavorite(deps: Deps, actorId: string, fileId: string, enabled: boolean): Promise<Result<null>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const acc = await fileAccess(deps, actor, fileId, 'VIEW');
  if (acc === undefined || acc.file.status !== 'active') return fail('not_found');
  await deps.repo.setFavorite(actorId, fileId, enabled, deps.now());
  await deps.repo.audit({ at: deps.now(), actorId, action: enabled ? 'file.favorite' : 'file.unfavorite', resourceType: 'file', resourceId: fileId, outcome: 'success' });
  return { ok: true, value: null };
}

export async function listRecent(deps: Deps, actorId: string): Promise<Result<FileListItem[]>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const rows = await deps.repo.listRecent(actorId, 50);
  const visible: FileListItem[] = [];
  for (const row of rows) {
    const acc = await fileAccess(deps, actor, row.id, 'VIEW');
    if (acc?.file.status === 'active') visible.push(row);
  }
  return { ok: true, value: visible };
}

export async function listVersions(deps: Deps, actorId: string, fileId: string): Promise<Result<VersionRecord[]>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const acc = await fileAccess(deps, actor, fileId, 'VIEW');
  if (acc === undefined) return fail('not_found');
  await auditAdmin(deps, actor, acc.admin, 'file', fileId);
  return { ok: true, value: await deps.repo.listVersions(fileId) };
}

// Restoring creates a NEW version (history is never rewritten). The bytes were already scanned and hashed, so the copy is
// clean at once; it still costs quota like any other version.
export async function restoreVersion(deps: Deps, actorId: string, fileId: string, versionId: string): Promise<Result<{ versionId: string }>> {
  const { repo, storage } = deps;
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const acc = await fileAccess(deps, actor, fileId, 'MANAGE_VERSIONS');
  if (acc === undefined || acc.file.status !== 'active') return fail('not_found');
  const old = await repo.getVersion(versionId);
  if (old === undefined || old.fileId !== fileId) return fail('not_found');
  if (old.scanState !== 'clean') return fail('not_available');
  if (acc.file.currentVersionId === old.id) return fail('already_current');

  const reserved = await repo.reserveQuota(actorId, old.sizeBytes, 0);
  if (!reserved.ok) return fail(reserved.reason);
  const newKey = newBlobKey();
  try {
    await storage.copy('blobs', old.blobKey, newKey);
  } catch (err) {
    await repo.releaseReservation(actorId, old.sizeBytes, 0);
    throw err;
  }
  const newId = deps.newId();
  await repo.transaction(async () => {
    await repo.insertVersion({ ...old, id: newId, versionNo: await repo.nextVersionNo(fileId), blobKey: newKey, scanState: 'clean', rejectReason: null, createdBy: actorId, createdAt: deps.now() });
    await repo.updateFile({ ...acc.file, currentVersionId: newId });
    await repo.commitReservation(actorId, old.sizeBytes, 0);
  });
  await repo.audit({ at: deps.now(), actorId, action: 'version.restore', resourceType: 'file', resourceId: fileId, outcome: 'success', metadata: { from: versionId } });
  return { ok: true, value: { versionId: newId } };
}

// ---------------------------------------------------------------- shares

// Permissions a grant may carry. Owners always keep SHARE and purge rights; grants never include them.
export const SHAREABLE: readonly ContentPermission[] = ['VIEW', 'DOWNLOAD', 'EDIT_METADATA', 'DELETE', 'MANAGE_VERSIONS'];

export async function createShare(
  deps: Deps,
  actorId: string,
  input: { fileId: string; targetUserId: string; permissions: string[]; expiresAt: number | null },
): Promise<Result<{ shareId: string }>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const acc = await fileAccess(deps, actor, input.fileId, 'SHARE');
  if (acc === undefined || acc.file.status !== 'active') return fail('not_found');
  const groupId = input.targetUserId.startsWith('group:') ? input.targetUserId.slice(6) : null;
  let principalId = input.targetUserId;
  let principalType: 'user' | 'group' = 'user';
  if (groupId !== null) {
    const group = (await deps.repo.listGroups(actor.orgUnitId ?? actor.orgUnit)).find((g) => g.id === groupId);
    const memberIds = group === undefined ? [] : await deps.repo.listGroupMemberIds(groupId);
    if (group === undefined || memberIds.length === 0) return fail('invalid_target');
    for (const memberId of memberIds) {
      const member = await deps.repo.getUser(memberId);
      if (member === undefined || !canShareWith(actor, member)) return fail('invalid_target');
    }
    principalId = groupId;
    principalType = 'group';
  } else {
    const target = await deps.repo.getUser(input.targetUserId);
    if (target === undefined || !canShareWith(actor, target)) return fail('invalid_target');
  }
  const perms = [...new Set(input.permissions)] as ContentPermission[];
  if (perms.length === 0 || perms.some((p) => !SHAREABLE.includes(p))) return fail('invalid_permissions');
  if (input.expiresAt !== null && input.expiresAt <= deps.now()) return fail('invalid_expiry');
  const share: ShareRecord = {
    id: deps.newId(), resourceType: 'file', resourceId: input.fileId, principalId, principalType, permissions: perms,
    expiresAt: input.expiresAt, revokedAt: null, createdBy: actorId, createdAt: deps.now(),
  };
  await deps.repo.insertShare(share);
  await deps.repo.audit({ at: deps.now(), actorId, action: 'share.create', resourceType: 'file', resourceId: input.fileId, outcome: 'success', metadata: { to: principalId, principalType, permissions: perms.join(',') } });
  return { ok: true, value: { shareId: share.id } };
}

export async function createFolderShare(deps: Deps, actorId: string, input: { folderId: string; targetUserId: string; permissions: string[]; expiresAt: number | null }): Promise<Result<{ shareId: string }>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const acc = await folderAccess(deps, actor, input.folderId, 'SHARE');
  if (acc === undefined) return fail('not_found');
  const groupId = input.targetUserId.startsWith('group:') ? input.targetUserId.slice(6) : null;
  let principalId = input.targetUserId;
  let principalType: 'user' | 'group' = 'user';
  if (groupId !== null) {
    const group = (await deps.repo.listGroups(actor.orgUnit)).find((g) => g.id === groupId);
    const memberIds = group === undefined ? [] : await deps.repo.listGroupMemberIds(groupId);
    if (group === undefined || memberIds.length === 0) return fail('invalid_target');
    for (const memberId of memberIds) {
      const member = await deps.repo.getUser(memberId);
      if (member === undefined || !canShareWith(actor, member)) return fail('invalid_target');
    }
    principalId = groupId;
    principalType = 'group';
  } else {
    const target = await deps.repo.getUser(input.targetUserId);
    if (target === undefined || !canShareWith(actor, target)) return fail('invalid_target');
  }
  const allowed = new Set<ContentPermission>([...SHAREABLE, 'UPLOAD']);
  const perms = [...new Set(input.permissions)] as ContentPermission[];
  if (perms.length === 0 || perms.some((p) => !allowed.has(p))) return fail('invalid_permissions');
  if (input.expiresAt !== null && input.expiresAt <= deps.now()) return fail('invalid_expiry');
  const share: ShareRecord = { id: deps.newId(), resourceType: 'folder', resourceId: input.folderId, principalId, principalType, permissions: perms, expiresAt: input.expiresAt, revokedAt: null, createdBy: actorId, createdAt: deps.now() };
  await deps.repo.insertShare(share);
  await deps.repo.audit({ at: deps.now(), actorId, action: 'share.folder.create', resourceType: 'folder', resourceId: input.folderId, outcome: 'success', metadata: { to: principalId, principalType, permissions: perms.join(',') } });
  return { ok: true, value: { shareId: share.id } };
}

export async function listFolderShares(deps: Deps, actorId: string, folderId: string): Promise<Result<ShareRecord[]>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  if (await folderAccess(deps, actor, folderId, 'SHARE') === undefined) return fail('not_found');
  return { ok: true, value: await deps.repo.listShares('folder', folderId) };
}

export async function listShares(deps: Deps, actorId: string, fileId: string): Promise<Result<ShareRecord[]>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const acc = await fileAccess(deps, actor, fileId, 'SHARE');
  if (acc === undefined) return fail('not_found');
  return { ok: true, value: await deps.repo.listShares('file', fileId) };
}

export type PublicShareLinkView = { id: string; expiresAt: number; revokedAt: number | null; createdAt: number; passwordProtected: boolean };

export async function listPublicShareLinks(deps: Deps, actorId: string, fileId: string): Promise<Result<PublicShareLinkView[]>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  if (await fileAccess(deps, actor, fileId, 'SHARE') === undefined) return fail('not_found');
  return { ok: true, value: (await deps.repo.listPublicShareLinks(fileId)).map((link) => ({
    id: link.id, expiresAt: link.expiresAt, revokedAt: link.revokedAt, createdAt: link.createdAt, passwordProtected: link.passwordHash !== null,
  })) };
}

export async function createPublicShareLink(
  deps: Deps, actorId: string, fileId: string, expiresAt: number, password: string,
): Promise<Result<{ id: string; token: string; expiresAt: number }>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const access = await fileAccess(deps, actor, fileId, 'SHARE');
  if (access === undefined || access.file.status !== 'active' || access.file.currentVersionId === null) return fail('not_found');
  const version = await deps.repo.getVersion(access.file.currentVersionId);
  if (version === undefined || version.scanState !== 'clean') return fail('version_not_shareable');
  const now = deps.now();
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt > now + 90 * 24 * 60 * 60 * 1000) return fail('invalid_expiry');
  if (password.length > 128 || (password !== '' && password.length < 10)) return fail('invalid_share_password');
  const token = randomBytes(32).toString('base64url');
  const link: PublicShareLinkRecord = {
    id: deps.newId(), fileId, versionId: version.id, tokenHash: createHash('sha256').update(token).digest('hex'),
    passwordHash: password === '' ? null : await hashPassword(password), expiresAt, revokedAt: null, createdBy: actorId, createdAt: now,
  };
  await deps.repo.insertPublicShareLink(link);
  await deps.repo.audit({ at: now, actorId, action: 'share.public.create', resourceType: 'file', resourceId: fileId, outcome: 'success', metadata: { linkId: link.id, expiresAt, passwordProtected: link.passwordHash !== null } });
  return { ok: true, value: { id: link.id, token, expiresAt } };
}

export async function requestFileAccess(
  deps: Deps, actorId: string, fileId: string, permissions: string[], reason: string,
): Promise<Result<{ requestId: string }>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const file = await deps.repo.getFile(fileId);
  const owner = file === undefined ? undefined : await deps.repo.getUser(file.ownerId);
  if (file === undefined || owner === undefined || file.status !== 'active' || owner.status !== 'active' || !canShareWith(owner, actor)) return fail('not_found');
  const cleanReason = reason.normalize('NFC').trim();
  if (cleanReason.length < 5 || cleanReason.length > 1000) return fail('invalid_reason');
  const allowed = new Set<ContentPermission>(['VIEW', 'DOWNLOAD']);
  const requested = [...new Set(permissions)] as ContentPermission[];
  if (requested.length === 0 || requested.some((p) => !allowed.has(p))) return fail('invalid_permissions');
  const missing: ContentPermission[] = [];
  for (const permission of requested) if (await fileAccess(deps, actor, fileId, permission) === undefined) missing.push(permission);
  if (missing.length === 0) return fail('already_has_access');
  const existing = await deps.repo.listAccessRequests([], actorId, 100);
  if (existing.some((r) => r.fileId === fileId && r.status === 'pending')) return fail('request_already_pending');
  const request: AccessRequestRecord = {
    id: deps.newId(), fileId, requesterId: actorId, ownerId: owner.id, permissions: missing,
    reason: cleanReason, status: 'pending', decidedBy: null, decidedAt: null, createdAt: deps.now(),
  };
  try { await deps.repo.insertAccessRequest(request); }
  catch (error) { if (isUniqueViolation(error)) return fail('request_already_pending'); throw error; }
  await deps.repo.audit({ at: deps.now(), actorId, action: 'share.access_request.create', resourceType: 'file', resourceId: fileId, outcome: 'success', metadata: { requestId: request.id, permissions: missing.join(',') } });
  return { ok: true, value: { requestId: request.id } };
}

export async function listFileAccessRequests(deps: Deps, actorId: string): Promise<Result<AccessRequestRecord[]>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const ownerIds = actor.role === 'super_admin' ? null : actor.role === 'region_manager' ? await scopeOwnerIds(deps, actor) : [actor.id];
  return { ok: true, value: await deps.repo.listAccessRequests(ownerIds, actorId, 100) };
}

export async function decideFileAccessRequest(
  deps: Deps, actorId: string, requestId: string, approve: boolean,
): Promise<Result<null>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const request = await deps.repo.getAccessRequest(requestId);
  if (request === undefined || request.status !== 'pending') return fail('not_found');
  const access = await fileAccess(deps, actor, request.fileId, 'SHARE');
  if (access === undefined || access.file.ownerId !== request.ownerId) return fail('not_found');
  const requester = await deps.repo.getUser(request.requesterId);
  if (requester === undefined || requester.status !== 'active' || !canShareWith(access.owner, requester)) return fail('invalid_target');
  const now = deps.now();
  const decided = await deps.repo.transaction(async () => {
    const claimed = await deps.repo.decideAccessRequest(requestId, approve ? 'approved' : 'denied', actorId, now);
    if (!claimed) return false;
    if (approve) {
      await deps.repo.insertShare({
        id: deps.newId(), resourceType: 'file', resourceId: request.fileId, principalId: requester.id, principalType: 'user',
        permissions: request.permissions, expiresAt: null, revokedAt: null, createdBy: actorId, createdAt: now,
      });
    }
    return true;
  });
  if (!decided) return fail('not_found');
  await deps.repo.audit({ at: now, actorId, action: approve ? 'share.access_request.approve' : 'share.access_request.deny', resourceType: 'file', resourceId: request.fileId, outcome: 'success', metadata: { requestId, requesterId: requester.id } });
  return { ok: true, value: null };
}

export async function revokePublicShareLink(deps: Deps, actorId: string, linkId: string): Promise<Result<null>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const link = await deps.repo.getPublicShareLink(linkId);
  if (link === undefined || link.revokedAt !== null) return fail('not_found');
  if (await fileAccess(deps, actor, link.fileId, 'SHARE') === undefined) return fail('not_found');
  await deps.repo.revokePublicShareLink(linkId, deps.now());
  await deps.repo.audit({ at: deps.now(), actorId, action: 'share.public.revoke', resourceType: 'file', resourceId: link.fileId, outcome: 'success', metadata: { linkId } });
  return { ok: true, value: null };
}

export async function revokeShare(deps: Deps, actorId: string, shareId: string): Promise<Result<null>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const share = await deps.repo.getShare(shareId);
  if (share === undefined || share.revokedAt !== null) return fail('not_found');
  const allowed = share.resourceType === 'folder'
    ? await folderAccess(deps, actor, share.resourceId, 'SHARE') !== undefined
    : await fileAccess(deps, actor, share.resourceId, 'SHARE') !== undefined;
  if (!allowed) return fail('not_found');
  await deps.repo.revokeShare(shareId, deps.now()); // takes effect immediately: shares are read on every access
  await deps.repo.audit({ at: deps.now(), actorId, action: 'share.revoke', resourceType: share.resourceType, resourceId: share.resourceId, outcome: 'success' });
  return { ok: true, value: null };
}

// ---------------------------------------------------------------- uploads, audit, quarantine

export async function listMyUploads(deps: Deps, actorId: string): Promise<Result<UploadSessionRecord[]>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  return { ok: true, value: await deps.repo.listUploadsForUser(actorId) };
}

export interface UploadStatus {
  sessionId: string;
  state: UploadSessionRecord['state'];
  offset: bigint;
  size: bigint;
  fileName: string;
  versionId: string | null;
  scanState: VersionRecord['scanState'] | null;
  rejectReason: string | null;
}

export async function uploadStatus(deps: Deps, actorId: string, sessionId: string): Promise<Result<UploadStatus>> {
  const s = await deps.repo.getUpload(sessionId);
  if (s === undefined || s.userId !== actorId) return fail('not_found');
  const v = s.versionId === null ? undefined : await deps.repo.getVersion(s.versionId);
  return {
    ok: true,
    value: { sessionId: s.id, state: s.state, offset: s.offset, size: s.expectedSize, fileName: s.originalName, versionId: s.versionId, scanState: v?.scanState ?? null, rejectReason: v?.rejectReason ?? null },
  };
}

export async function listAudit(deps: Deps, actorId: string, limit: number, beforeId: string | null): Promise<Result<AuditRow[]>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  if (actor.role === 'user') return fail('forbidden');
  return { ok: true, value: await deps.repo.listAudit(await scopeOwnerIds(deps, actor), Math.min(limit, 200), beforeId) };
}

// Metadata only: a quarantined file is never downloadable, not even by managers (ADR-0004).
export async function listQuarantine(deps: Deps, actorId: string): Promise<Result<QuarantineItem[]>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  if (actor.role === 'user') return fail('forbidden');
  return { ok: true, value: await deps.repo.listQuarantine(await scopeOwnerIds(deps, actor), 200) };
}


// ---------------------------------------------------------------- governance and retention
export async function setLegalHold(deps:Deps,actorId:string,fileId:string,enabled:boolean,reason:string):Promise<Result<null>>{
  const actor=await activeActor(deps,actorId);
  if(!actor)return fail('unauthorized');
  if(actor.role!=='super_admin')return fail('forbidden');
  const file=await deps.repo.getFile(fileId);if(!file)return fail('not_found');
  const clean=reason.normalize('NFC').trim();
  if(clean.length<5||clean.length>1000)return fail('validation',[{field:'reason',code:'invalid'}]);
  const current=await deps.repo.getFileGovernance(fileId);
  if(!current)return fail('not_found');
  if(current.legalHold===enabled)return fail('invalid_state');
  await deps.repo.setLegalHold(fileId,enabled,actorId,clean,deps.now());
  await deps.repo.audit({at:deps.now(),actorId,action:enabled?'file.legal_hold.enable':'file.legal_hold.release',
    resourceType:'file',resourceId:fileId,outcome:'success',metadata:{reason:clean}});
  return {ok:true,value:null};
}

export async function setRetentionPolicy(deps:Deps,actorId:string,fileId:string,policyId:string|null):Promise<Result<null>>{
  const actor=await activeActor(deps,actorId);
  if(!actor)return fail('unauthorized');
  if(actor.role!=='super_admin')return fail('forbidden');
  const file=await deps.repo.getFile(fileId);if(!file)return fail('not_found');
  const policies=await deps.repo.listRetentionPolicies();
  const selected=policyId===null?null:policies.find(p=>p.id===policyId||p.name===policyId);
  if(policyId!==null&&!selected)return fail('invalid_target');
  await deps.repo.setFileRetentionPolicy(fileId,selected?.id??null);
  await deps.repo.audit({at:deps.now(),actorId,action:'file.retention_policy.set',resourceType:'file',resourceId:fileId,
    outcome:'success',metadata:{policyId}});
  return {ok:true,value:null};
}

export async function listRetentionPolicies(deps:Deps,actorId:string):Promise<Result<RetentionPolicyRecord[]>>{
  const actor=await activeActor(deps,actorId);
  if(!actor)return fail('unauthorized');
  if(actor.role!=='super_admin')return fail('forbidden');
  return {ok:true,value:await deps.repo.listRetentionPolicies()};
}

export async function saveRetentionPolicy(deps:Deps,actorId:string,p:RetentionPolicyRecord):Promise<Result<null>>{
  const actor=await activeActor(deps,actorId);
  if(!actor)return fail('unauthorized');
  if(actor.role!=='super_admin')return fail('forbidden');
  const name=p.name.trim().toLowerCase();
  if(!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(name)||
    !Number.isInteger(p.trashDays)||p.trashDays<0||p.trashDays>36500||
    !Number.isInteger(p.oldVersionDays)||p.oldVersionDays<0||p.oldVersionDays>36500||
    !Number.isInteger(p.minVersionsKept)||p.minVersionsKept<1||p.minVersionsKept>100){
    return fail('validation',[{field:'retentionPolicy',code:'invalid'}]);
  }
  const existing=await deps.repo.listRetentionPolicies();
  if(!p.isDefault&&existing.some(x=>x.name===name&&x.isDefault))return fail('default_policy_required');
  await deps.repo.upsertRetentionPolicy({...p,name});
  await deps.repo.audit({at:deps.now(),actorId,action:'retention_policy.save',resourceType:'retention_policy',resourceId:p.id??name,
    outcome:'success',metadata:{name,trashDays:p.trashDays,oldVersionDays:p.oldVersionDays,minVersionsKept:p.minVersionsKept,
      permanentDeleteAdminOnly:p.permanentDeleteAdminOnly,isDefault:p.isDefault}});
  return {ok:true,value:null};
}


export async function setVersionImmutability(deps:Deps,actorId:string,versionId:string,until:number|null,reason:string):Promise<Result<null>>{
  const actor=await activeActor(deps,actorId);
  if(!actor)return fail('unauthorized');
  if(actor.role!=='super_admin')return fail('forbidden');
  const version=await deps.repo.getVersion(versionId);if(!version)return fail('not_found');
  const clean=reason.normalize('NFC').trim();
  if(clean.length<5||clean.length>1000)return fail('validation',[{field:'reason',code:'invalid'}]);
  if(until!==null&&(!Number.isSafeInteger(until)||until<=deps.now()))return fail('validation',[{field:'until',code:'invalid'}]);
  await deps.repo.setVersionImmutableUntil(versionId,until);
  await deps.repo.audit({at:deps.now(),actorId,action:until===null?'version.immutability.release':'version.immutability.set',
    resourceType:'version',resourceId:versionId,outcome:'success',metadata:{until,reason:clean}});
  return {ok:true,value:null};
}


export interface PurgeVersionBatchResult { purged: string[]; failed: Array<{ versionId: string; code: string }>; }

export async function purgeVersionBatch(deps: Deps, actorId: string, fileId: string, versionIds: string[], reason: string): Promise<Result<PurgeVersionBatchResult>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const acc = await fileAccess(deps, actor, fileId, 'MANAGE_VERSIONS');
  if (acc === undefined || acc.file.status !== 'active') return fail('not_found');
  const ids = [...new Set(versionIds)];
  const cleanReason = reason.normalize('NFC').trim();
  if (ids.length === 0 || ids.length > 50 || ids.some((id) => typeof id !== 'string' || id.length > 128)) return fail('invalid_selection');
  if (cleanReason.length < 5) return fail('purge_reason_required');
  if (cleanReason.length > 500) return fail('invalid_reason');
  const governance = await deps.repo.getFileGovernance(fileId);
  if (governance === undefined) return fail('not_found');
  if (governance.permanentDeleteAdminOnly && actor.role !== 'super_admin') return fail('admin_required');

  const purged: string[] = [];
  const failed: Array<{ versionId: string; code: string }> = [];
  for (const versionId of ids) {
    const version = await deps.repo.getVersion(versionId);
    if (version === undefined || version.fileId !== fileId) { failed.push({ versionId, code: 'not_found' }); continue; }
    if (version.scanState !== 'clean') { failed.push({ versionId, code: 'not_available' }); continue; }
    if (version.id === acc.file.currentVersionId) { failed.push({ versionId, code: 'current_version_protected' }); continue; }
    if (governance.legalHold) { failed.push({ versionId, code: 'legal_hold' }); continue; }
    if (version.immutableUntil !== null && version.immutableUntil !== undefined && version.immutableUntil > deps.now()) { failed.push({ versionId, code: 'immutable_retention' }); continue; }
    const removed = await deps.repo.purgeVersion(versionId, actor.role === 'super_admin', deps.now());
    if (removed === null) { failed.push({ versionId, code: 'retention_protected' }); continue; }
    for (const stage of STAGES) await deps.storage.remove(stage, removed.blobKey);
    purged.push(versionId);
    await deps.repo.audit({ at: deps.now(), actorId, action: 'version.purge.manual', resourceType: 'version', resourceId: versionId, outcome: 'success', metadata: { fileId, reason: cleanReason, sizeBytes: removed.sizeBytes.toString() } });
  }
  await auditAdmin(deps, actor, acc.admin, 'file', fileId);
  await deps.repo.audit({ at: deps.now(), actorId, action: 'version.purge_batch', resourceType: 'file', resourceId: fileId, outcome: failed.length === 0 ? 'success' : 'error', metadata: { requested: ids.length, purged: purged.length, failed: failed.length, reason: cleanReason } });
  return { ok: true, value: { purged, failed } };
}

export async function purgeQuarantinedVersion(deps:Deps,actorId:string,versionId:string,reason:string):Promise<Result<null>>{
  const actor=await activeActor(deps,actorId);
  if(!actor)return fail('unauthorized');
  if(actor.role!=='super_admin')return fail('forbidden');
  const version=await deps.repo.getVersion(versionId);if(!version)return fail('not_found');
  if(version.scanState!=='rejected'&&version.scanState!=='failed')return fail('invalid_state');
  const file=await deps.repo.getFile(version.fileId);if(!file)return fail('not_found');
  const clean=reason.normalize('NFC').trim();
  if(clean.length<5||clean.length>1000)return fail('validation',[{field:'reason',code:'invalid'}]);
  const governance=await deps.repo.getFileGovernance(file.id);if(!governance)return fail('not_found');
  if(governance.legalHold)return fail('legal_hold');
  if(version.immutableUntil!==null&&version.immutableUntil!==undefined&&version.immutableUntil>deps.now())return fail('immutable_retention');

  const versions=await deps.repo.listVersions(file.id);
  if(file.status==='trashed'&&file.currentVersionId===null&&versions.length===1){
    const result=await purgeFile(deps,actorId,file.id,clean);
    return result.ok?{ok:true,value:null}:result;
  }
  const removed=await deps.repo.purgeVersion(versionId,true);
  if(removed===null)return fail('retention_protected');
  for(const stage of STAGES)await deps.storage.remove(stage,removed.blobKey);
  await deps.repo.audit({at:deps.now(),actorId,action:'quarantine.purge',resourceType:'version',resourceId:versionId,
    outcome:'success',metadata:{reason:clean,sizeBytes:removed.sizeBytes.toString()}});
  return {ok:true,value:null};
}
