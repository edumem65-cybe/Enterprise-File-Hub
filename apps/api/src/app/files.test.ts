import { createHash } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './test-world.ts';
import { completeScan, finalizeUpload, issueDownload, receiveChunk, startUpload } from './use-cases.ts';
import { createShare } from './files.ts';
import { authorizedDownloadBundle, authorizedVersionBundle, authorizedVersionPair, copyFile, copyFolder, createFolder, listFavorites, listRecent, restoreTrashBatch, purgeTrashBatch, purgeVersionBatch, moveFile, purgeFile, saveRetentionPolicy, setFavorite, setLegalHold, setRetentionPolicy, setVersionImmutability, purgeQuarantinedVersion, trashFile, listTrash, createPublicShareLink, listPublicShareLinks, revokePublicShareLink, requestFileAccess, listFileAccessRequests, decideFileAccessRequest } from './files.ts';

const CT='application/offset+octet-stream';

async function makeCleanFile(w:Awaited<ReturnType<typeof setup>>,folderId='f-uA1'):Promise<string>{
  const started=await startUpload(w.deps,w.userA1,{folderId,fileName:'contract.pdf',uploadLength:'10'});
  assert.ok(started.ok);
  const sent=await receiveChunk(w.deps,w.userA1,started.value.sessionId,{contentType:CT,uploadOffset:'0',contentLength:'10'});
  assert.ok(sent.ok);
  const finalized=await finalizeUpload(w.deps,w.userA1,started.value.sessionId,{finalizeKey:'finish',sha256:'a'.repeat(64),header:new TextEncoder().encode('%PDF-1.7')});
  assert.ok(finalized.ok);
  const scanned=await completeScan(w.deps,finalized.value.versionId,{kind:'clean'},1);
  assert.ok(scanned.ok);
  return (await w.repo.getVersion(finalized.value.versionId))!.fileId;
}

test('legal hold prevents permanent deletion until a separately audited release',async()=>{
  const w=await setup();
  const fileId=await makeCleanFile(w);
  assert.ok((await trashFile(w.deps,w.userA1,fileId)).ok);
  assert.ok((await saveRetentionPolicy(w.deps,w.admin,{name:'immediate-trash',trashDays:0,oldVersionDays:0,minVersionsKept:1,permanentDeleteAdminOnly:false,isDefault:false})).ok);
  assert.ok((await setRetentionPolicy(w.deps,w.admin,fileId,'immediate-trash')).ok);
  assert.ok((await setLegalHold(w.deps,w.admin,fileId,true,'court preservation order')).ok);
  const blocked=await purgeFile(w.deps,w.admin,fileId,'requested cleanup');
  assert.deepEqual(blocked,{ok:false,code:'legal_hold'});
  assert.ok((await setLegalHold(w.deps,w.admin,fileId,false,'counsel confirms release')).ok);
  assert.ok((await purgeFile(w.deps,w.admin,fileId,'approved final purge')).ok);
  assert.equal(await w.repo.getFile(fileId),undefined);
  assert.ok(w.repo.auditLog.some(e=>e.action==='file.legal_hold.enable'));
  assert.ok(w.repo.auditLog.some(e=>e.action==='file.legal_hold.release'));
});

test('admin-only retention requires super admin and a documented purge reason',async()=>{
  const w=await setup();
  const fileId=await makeCleanFile(w);
  assert.ok((await trashFile(w.deps,w.userA1,fileId)).ok);
  assert.ok((await saveRetentionPolicy(w.deps,w.admin,{name:'protected',trashDays:0,oldVersionDays:0,minVersionsKept:1,permanentDeleteAdminOnly:true,isDefault:false})).ok);
  assert.ok((await setRetentionPolicy(w.deps,w.admin,fileId,'protected')).ok);
  assert.deepEqual(await purgeFile(w.deps,w.userA1,fileId,'owner request'),{ok:false,code:'admin_required'});
  assert.deepEqual(await purgeFile(w.deps,w.admin,fileId,'no'),{ok:false,code:'purge_reason_required'});
  assert.ok((await purgeFile(w.deps,w.admin,fileId,'approved by records manager')).ok);
});


test('immutable version deadline blocks purge until an audited release',async()=>{
  const w=await setup();
  const fileId=await makeCleanFile(w);
  assert.ok((await trashFile(w.deps,w.userA1,fileId)).ok);
  assert.ok((await saveRetentionPolicy(w.deps,w.admin,{name:'immediate-immutable',trashDays:0,oldVersionDays:0,minVersionsKept:1,permanentDeleteAdminOnly:false,isDefault:false})).ok);
  assert.ok((await setRetentionPolicy(w.deps,w.admin,fileId,'immediate-immutable')).ok);
  const versions=await w.repo.listVersions(fileId);
  const until=w.clock.now+7*86_400_000;
  assert.ok((await setVersionImmutability(w.deps,w.admin,versions[0]!.id,until,'records retention order')).ok);
  assert.deepEqual(await purgeFile(w.deps,w.admin,fileId,'approved final purge'),{ok:false,code:'immutable_retention'});
  assert.ok((await setVersionImmutability(w.deps,w.admin,versions[0]!.id,null,'retention order released')).ok);
  assert.ok((await purgeFile(w.deps,w.admin,fileId,'approved final purge')).ok);
});


test('quarantine purge removes only a rejected version and preserves the clean current version',async()=>{
  const w=await setup();
  const fileId=await makeCleanFile(w);
  const clean=(await w.repo.listVersions(fileId))[0]!;
  const rejected={...clean,id:'rejected-version-id',versionNo:2,blobKey:'rejected-blob-key',scanState:'rejected' as const,rejectReason:'infected'};
  await w.repo.insertVersion(rejected);
  const purged=await purgeQuarantinedVersion(w.deps,w.admin,rejected.id,'confirmed malware');
  assert.ok(purged.ok);
  assert.equal(await w.repo.getVersion(rejected.id),undefined);
  assert.equal((await w.repo.getFile(fileId))?.currentVersionId,clean.id);
  assert.equal((await w.repo.listVersions(fileId)).length,1);
});

test('moving a file requires edit access to source and upload access to a same-owner destination',async()=>{
  const w=await setup();
  const fileId=await makeCleanFile(w);
  const target=await createFolder(w.deps,w.userA1,null,'archive');
  assert.ok(target.ok);
  const moved=await moveFile(w.deps,w.userA1,fileId,target.value.folderId);
  assert.ok(moved.ok);
  assert.equal((await w.repo.getFile(fileId))?.folderId,target.value.folderId);
  assert.ok(w.repo.auditLog.some(e=>e.action==='file.move'&&e.resourceId===fileId));
  const otherOwner=await createFolder(w.deps,w.userA2,null,'private');
  assert.ok(otherOwner.ok);
  assert.deepEqual(await moveFile(w.deps,w.userA1,fileId,otherOwner.value.folderId),{ok:false,code:'not_found'});
});

test('favorites are user-scoped and require continued view permission',async()=>{
  const w=await setup();
  const fileId=await makeCleanFile(w);
  assert.ok((await setFavorite(w.deps,w.userA1,fileId,true)).ok);
  const ownFavorites=await listFavorites(w.deps,w.userA1); if(!ownFavorites.ok) throw new Error(ownFavorites.code);
  const otherFavorites=await listFavorites(w.deps,w.userA2); if(!otherFavorites.ok) throw new Error(otherFavorites.code);
  assert.equal(ownFavorites.value.length,1);
  assert.equal(otherFavorites.value.length,0);
  assert.ok((await setFavorite(w.deps,w.userA1,fileId,false)).ok);
  const clearedFavorites=await listFavorites(w.deps,w.userA1); if(!clearedFavorites.ok) throw new Error(clearedFavorites.code);
  assert.equal(clearedFavorites.value.length,0);
});

test('authorized download records a per-user recent file entry',async()=>{
  const w=await setup();
  const fileId=await makeCleanFile(w);
  const version=(await w.repo.listVersions(fileId))[0]!;
  assert.ok((await issueDownload(w.deps,w.userA1,version.id)).ok);
  const ownRecent=await listRecent(w.deps,w.userA1); if(!ownRecent.ok) throw new Error(ownRecent.code);
  const otherRecent=await listRecent(w.deps,w.userA2); if(!otherRecent.ok) throw new Error(otherRecent.code);
  assert.equal(ownRecent.value[0]?.id,fileId);
  assert.equal(otherRecent.value.length,0);
});

test('bulk ZIP authorization rejects inaccessible or unscanned files and limits selection size',async()=>{
  const w=await setup();
  const fileId=await makeCleanFile(w);
  const allowed=await authorizedDownloadBundle(w.deps,w.userA1,[fileId,fileId]);
  assert.ok(allowed.ok);
  assert.equal(allowed.value.length,1);
  assert.deepEqual(await authorizedDownloadBundle(w.deps,w.userA2,[fileId]),{ok:false,code:'not_found'});
  assert.deepEqual(await authorizedDownloadBundle(w.deps,w.userA1,[]),{ok:false,code:'invalid_selection'});
  assert.deepEqual(await authorizedDownloadBundle(w.deps,w.userA1,Array.from({length:51},(_,i)=>'file-'+i)),{ok:false,code:'invalid_selection'});
});

test('copy creates an independent clean file, charges destination quota and audits the source',async()=>{
  const w=await setup();
  const sourceId=await makeCleanFile(w);
  const before=await w.repo.getUsage(w.userA1);
  const destination=await createFolder(w.deps,w.userA1,null,'archive');
  assert.ok(destination.ok);
  const copied=await copyFile(w.deps,w.userA1,sourceId,destination.value.folderId);
  assert.ok(copied.ok, copied.ok ? '' : copied.code);
  const copy=await w.repo.getFile(copied.value.fileId);
  assert.ok(copy);
  assert.notEqual(copy.id,sourceId);
  assert.equal(copy.name,'contract - کپی.pdf');
  assert.equal(copy.status,'active');
  const version=await w.repo.getVersion(copy.currentVersionId!);
  assert.equal(version?.scanState,'clean');
  assert.notEqual(version?.blobKey,(await w.repo.getVersion((await w.repo.getFile(sourceId))!.currentVersionId!))?.blobKey);
  const after=await w.repo.getUsage(w.userA1);
  assert.equal(after.fileCount,before.fileCount+1);
  assert.equal(after.usedBytes,before.usedBytes+10n);
  assert.ok(w.repo.auditLog.some(e=>e.action==='file.copy'&&e.resourceId===copy.id));
});

test('copy folder duplicates nested structure and clean files under destination quota',async()=>{
  const w=await setup();
  const source=await createFolder(w.deps,w.userA1,null,'projects');
  assert.ok(source.ok);
  const nested=await createFolder(w.deps,w.userA1,source.value.folderId,'reports');
  assert.ok(nested.ok);
  const fileId=await makeCleanFile(w,nested.value.folderId);
  const destination=await createFolder(w.deps,w.userA1,null,'archive');
  assert.ok(destination.ok);
  const copied=await copyFolder(w.deps,w.userA1,source.value.folderId,destination.value.folderId);
  assert.ok(copied.ok,copied.ok?'':copied.code);
  const root=await w.repo.getFolderFull(copied.value.folderId);
  assert.equal(root?.name,'projects - کپی');
  const child=(await w.repo.listChildFolders(copied.value.folderId,w.userA1))[0];
  assert.equal(child?.name,'reports');
  const copiedFiles=await w.repo.listFiles(child!.id);
  assert.equal(copiedFiles.length,1);
  assert.equal(copiedFiles[0]?.name,'contract.pdf');
  assert.notEqual(copiedFiles[0]?.id,fileId);
  assert.ok(w.repo.auditLog.some(e=>e.action==='folder.copy'&&e.resourceId===copied.value.folderId));
});

test('version comparison requires view access and two clean versions of the same file',async()=>{
  const w=await setup();
  const fileId=await makeCleanFile(w);
  const original=(await w.repo.listVersions(fileId))[0]!;
  await w.repo.updateVersion({ ...original, detectedMime: 'text/plain' });
  const next={ ...original, id: 'version-two', versionNo: 2, blobKey: 'second-text-blob', sizeBytes: 12n, sha256: 'b'.repeat(64), detectedMime: 'text/plain', createdAt: w.clock.now+1000 };
  await w.repo.insertVersion(next);
  const file=await w.repo.getFile(fileId);
  assert.ok(file);
  await w.repo.updateFile({ ...file, currentVersionId: next.id });
  const allowed=await authorizedVersionPair(w.deps,w.userA1,fileId,original.id,next.id);
  assert.ok(allowed.ok,allowed.ok?'':allowed.code);
  assert.equal(allowed.value.left.versionNo,1);
  assert.equal(allowed.value.right.versionNo,2);
  assert.deepEqual(await authorizedVersionPair(w.deps,w.userA2,fileId,original.id,next.id),{ok:false,code:'not_found'});
  assert.deepEqual(await authorizedVersionPair(w.deps,w.userA1,fileId,original.id,original.id),{ok:false,code:'same_version'});
});

test('batch trash restore reports per-file conflicts and restores allowed files',async()=>{
  const w=await setup();
  const user=await w.repo.getUser(w.userA1);
  assert.ok(user);
  await w.repo.updateUser({ ...user, maxFiles: 10 });
  const first=await makeCleanFile(w);
  const otherFolder=await createFolder(w.deps,w.userA1,null,'second-folder');
  assert.ok(otherFolder.ok);
  const second=await makeCleanFile(w,otherFolder.value.folderId);
  assert.ok((await trashFile(w.deps,w.userA1,first)).ok);
  assert.ok((await trashFile(w.deps,w.userA1,second)).ok);
  const replacement=await makeCleanFile(w);
  assert.notEqual(replacement,first);
  const result=await restoreTrashBatch(w.deps,w.userA1,[first,second,first]);
  assert.ok(result.ok,result.ok?'':result.code);
  assert.deepEqual(result.value.restored,[second]);
  assert.deepEqual(result.value.failed,[{fileId:first,code:'name_taken'}]);
  assert.equal((await w.repo.getFile(first))?.status,'trashed');
  assert.equal((await w.repo.getFile(second))?.status,'active');
  assert.ok(w.repo.auditLog.some(e=>e.action==='trash.restore_batch'&&e.outcome==='error'));
});

test('batch trash restore rejects empty and oversized selections',async()=>{
  const w=await setup();
  assert.deepEqual(await restoreTrashBatch(w.deps,w.userA1,[]),{ok:false,code:'invalid_selection'});
  assert.deepEqual(await restoreTrashBatch(w.deps,w.userA1,Array.from({length:101},(_,i)=>String(i))),{ok:false,code:'invalid_selection'});
});


test('batch permanent deletion preserves legal holds and reports partial outcomes', async () => {
  const w = await setup();
  const first = await makeCleanFile(w);
  const other = await createFolder(w.deps, w.userA1, null, 'other-purge-target');
  assert.ok(other.ok);
  const second = await makeCleanFile(w, other.value.folderId);
  assert.ok((await trashFile(w.deps, w.userA1, first)).ok);
  assert.ok((await trashFile(w.deps, w.userA1, second)).ok);
  assert.ok((await saveRetentionPolicy(w.deps,w.admin,{name:'immediate-batch',trashDays:0,oldVersionDays:0,minVersionsKept:1,permanentDeleteAdminOnly:false,isDefault:false})).ok);
  assert.ok((await setRetentionPolicy(w.deps,w.admin,first,'immediate-batch')).ok);
  assert.ok((await setRetentionPolicy(w.deps,w.admin,second,'immediate-batch')).ok);
  assert.ok((await setLegalHold(w.deps, w.admin, first, true, 'legal preservation order')).ok);
  const result = await purgeTrashBatch(w.deps, w.admin, [first, second, first], 'approved bulk cleanup');
  assert.ok(result.ok, result.ok ? '' : result.code);
  assert.deepEqual(result.value.purged, [second]);
  assert.deepEqual(result.value.failed, [{ fileId: first, code: 'legal_hold' }]);
  assert.ok(await w.repo.getFile(first));
  assert.equal(await w.repo.getFile(second), undefined);
  assert.ok(w.repo.auditLog.some(e => e.action === 'trash.purge_batch' && e.outcome === 'error'));
});

test('batch permanent deletion rejects invalid reason and oversized selection', async () => {
  const w = await setup();
  assert.deepEqual(await purgeTrashBatch(w.deps, w.admin, ['file-1'], 'no'), { ok: false, code: 'purge_reason_required' });
  assert.deepEqual(await purgeTrashBatch(w.deps, w.admin, ['file-1'], 'x'.repeat(501)), { ok: false, code: 'invalid_reason' });
  assert.deepEqual(await purgeTrashBatch(w.deps, w.admin, Array.from({ length: 101 }, (_, i) => String(i)), 'approved cleanup'), { ok: false, code: 'invalid_selection' });
});


test('bulk version download authorizes every clean version of the same file', async () => {
  const w = await setup();
  const fileId = await makeCleanFile(w);
  const first = (await w.repo.listVersions(fileId))[0]!;
  const second = { ...first, id: 'version-bulk-two', versionNo: 2, blobKey: 'bulk-version-two', createdAt: w.clock.now + 1000 };
  await w.repo.insertVersion(second);
  const file = await w.repo.getFile(fileId);
  assert.ok(file);
  await w.repo.updateFile({ ...file, currentVersionId: second.id });
  const result = await authorizedVersionBundle(w.deps, w.userA1, fileId, [first.id, second.id, first.id]);
  assert.ok(result.ok, result.ok ? '' : result.code);
  assert.deepEqual(result.value.map(x => x.versionId), [first.id, second.id]);
  assert.deepEqual(result.value.map(x => x.fileName), ['contract-v1.pdf', 'contract-v2.pdf']);
  assert.deepEqual(await authorizedVersionBundle(w.deps, w.userA2, fileId, [first.id]), { ok: false, code: 'not_found' });
  assert.deepEqual(await authorizedVersionBundle(w.deps, w.userA1, fileId, []), { ok: false, code: 'invalid_selection' });
  assert.deepEqual(await authorizedVersionBundle(w.deps, w.userA1, fileId, Array.from({ length: 51 }, (_, i) => String(i))), { ok: false, code: 'invalid_selection' });
  assert.ok(w.repo.auditLog.some(e => e.action === 'download.version_bundle_authorized'));
});


test('batch version purge preserves current and immutable versions and reports partial results', async () => {
  const w = await setup();
  const fileId = await makeCleanFile(w);
  const first = (await w.repo.listVersions(fileId))[0]!;
  const second = { ...first, id: 'version-retention-two', versionNo: 2, blobKey: 'retention-two', createdAt: w.clock.now + 1000 };
  const third = { ...first, id: 'version-retention-three', versionNo: 3, blobKey: 'retention-three', createdAt: w.clock.now + 2000 };
  await w.repo.insertVersion(second);
  await w.repo.insertVersion(third);
  await w.repo.updateVersion({ ...second, immutableUntil: w.clock.now + 60_000 });
  const file = await w.repo.getFile(fileId);
  assert.ok(file);
  await w.repo.updateFile({ ...file, currentVersionId: third.id });
  const result = await purgeVersionBatch(w.deps, w.userA1, fileId, [first.id, second.id, third.id, first.id], 'approved historical cleanup');
  assert.ok(result.ok, result.ok ? '' : result.code);
  assert.deepEqual(result.value.purged, [first.id]);
  assert.deepEqual(result.value.failed, [
    { versionId: second.id, code: 'immutable_retention' },
    { versionId: third.id, code: 'current_version_protected' },
  ]);
  assert.equal(await w.repo.getVersion(first.id), undefined);
  assert.ok(await w.repo.getVersion(second.id));
  assert.ok(await w.repo.getVersion(third.id));
  assert.ok(w.repo.auditLog.some(e => e.action === 'version.purge_batch' && e.outcome === 'error'));
});

test('batch version purge requires a reason and caps the selection', async () => {
  const w = await setup();
  const fileId = await makeCleanFile(w);
  assert.deepEqual(await purgeVersionBatch(w.deps, w.userA1, fileId, ['v1'], 'no'), { ok: false, code: 'purge_reason_required' });
  assert.deepEqual(await purgeVersionBatch(w.deps, w.userA1, fileId, Array.from({ length: 51 }, (_, i) => String(i)), 'approved cleanup'), { ok: false, code: 'invalid_selection' });
});


test('version purge requires MANAGE_VERSIONS rather than the broader DELETE permission', async () => {
  const w = await setup();
  const fileId = await makeCleanFile(w);
  const current = (await w.repo.listVersions(fileId))[0]!;
  const old = { ...current, id: 'shared-old-version', versionNo: 1, blobKey: 'shared-old-version-blob', createdAt: w.clock.now - 1000 };
  await w.repo.insertVersion(old);
  const file = await w.repo.getFile(fileId);
  assert.ok(file);
  await w.repo.updateFile({ ...file, currentVersionId: current.id });
  await w.repo.insertShare({ id: 'delete-only-share', resourceType: 'file', resourceId: fileId, principalId: w.userA2, permissions: ['DELETE'], expiresAt: null, revokedAt: null, createdBy: w.userA1, createdAt: w.clock.now });
  assert.deepEqual(await purgeVersionBatch(w.deps, w.userA2, fileId, [old.id], 'approved historical cleanup'), { ok: false, code: 'not_found' });
  await w.repo.insertShare({ id: 'manage-versions-share', resourceType: 'file', resourceId: fileId, principalId: w.userA2, permissions: ['MANAGE_VERSIONS'], expiresAt: null, revokedAt: null, createdBy: w.userA1, createdAt: w.clock.now });
  const result = await purgeVersionBatch(w.deps, w.userA2, fileId, [old.id], 'approved historical cleanup');
  assert.ok(result.ok, result.ok ? '' : result.code);
  assert.deepEqual(result.value.purged, [old.id]);
  assert.equal(await w.repo.getVersion(old.id), undefined);
});

test('a group share grants the selected permissions to every current group member', async () => {
  const w = await setup();
  const { createOrganizationGroup } = await import('./admin.ts');
  const fileId = await makeCleanFile(w);
  const group = await createOrganizationGroup(w.deps, w.admin, 'Project team', [w.userA2]);
  assert.ok(group.ok);
  if (!group.ok) return;
  const shared = await createShare(w.deps, w.userA1, { fileId, targetUserId: `group:${group.value.groupId}`, permissions: ['VIEW', 'DOWNLOAD'], expiresAt: null });
  assert.ok(shared.ok, shared.ok ? '' : shared.code);
  assert.deepEqual([...await w.repo.sharePermissions(w.userA2, fileId)].sort(), ['DOWNLOAD', 'VIEW']);
  assert.equal((await w.repo.listShares('file', fileId))[0]?.principalType, 'group');
});

test('public share links store only a token hash, expire, and can be revoked immediately', async () => {
  const w = await setup();
  const fileId = await makeCleanFile(w);
  const created = await createPublicShareLink(w.deps, w.userA1, fileId, w.clock.now + 60_000, '');
  assert.ok(created.ok, created.ok ? '' : created.code);
  if (!created.ok) return;
  assert.equal(created.value.token.length >= 32, true);
  const tokenHash = createHash('sha256').update(created.value.token).digest('hex');
  const stored = await w.repo.getPublicShareLinkByTokenHash(tokenHash);
  assert.ok(stored);
  assert.notEqual(stored.tokenHash, created.value.token);
  assert.equal(stored.passwordHash, null);
  const listed = await listPublicShareLinks(w.deps, w.userA1, fileId);
  assert.ok(listed.ok);
  if (listed.ok) assert.equal(listed.value[0]?.id, created.value.id);
  const revoked = await revokePublicShareLink(w.deps, w.userA1, created.value.id);
  assert.deepEqual(revoked, { ok: true, value: null });
  assert.notEqual((await w.repo.getPublicShareLink(created.value.id))?.revokedAt, null);
});

test('file access requests are scoped, auditable, and create a share only after approval', async () => {
  const w = await setup();
  const fileId = await makeCleanFile(w);
  const requested = await requestFileAccess(w.deps, w.userA2, fileId, ['VIEW', 'DOWNLOAD'], 'Need to review this document');
  assert.ok(requested.ok, requested.ok ? '' : requested.code);
  if (!requested.ok) return;
  assert.deepEqual(await requestFileAccess(w.deps, w.userA2, fileId, ['VIEW'], 'Another request'), { ok: false, code: 'request_already_pending' });
  const incoming = await listFileAccessRequests(w.deps, w.userA1);
  assert.ok(incoming.ok);
  if (incoming.ok) assert.equal(incoming.value[0]?.id, requested.value.requestId);
  assert.deepEqual(await decideFileAccessRequest(w.deps, w.userA1, requested.value.requestId, true), { ok: true, value: null });
  assert.ok((await w.repo.sharePermissions(w.userA2, fileId)).has('VIEW'));
  assert.equal((await w.repo.getAccessRequest(requested.value.requestId))?.status, 'approved');
  assert.ok(w.repo.auditLog.some(e => e.action === 'share.access_request.approve'));
});

test('public share passwords are hashed and short passwords are rejected', async () => {
  const w = await setup();
  const fileId = await makeCleanFile(w);
  assert.deepEqual(await createPublicShareLink(w.deps, w.userA1, fileId, w.clock.now + 60_000, 'short'), { ok: false, code: 'invalid_share_password' });
  const created = await createPublicShareLink(w.deps, w.userA1, fileId, w.clock.now + 60_000, 'long-enough-share-password');
  assert.ok(created.ok);
  if (!created.ok) return;
  const tokenHash = createHash('sha256').update(created.value.token).digest('hex');
  const stored = await w.repo.getPublicShareLinkByTokenHash(tokenHash);
  assert.ok(stored?.passwordHash);
  assert.notEqual(stored.passwordHash, 'long-enough-share-password');
  const listed = await listPublicShareLinks(w.deps, w.userA1, fileId);
  assert.ok(listed.ok && listed.value[0]?.passwordProtected);
});


test('manual purge respects the minimum trash retention period and reports eligibility', async () => {
  const w = await setup();
  const fileId = await makeCleanFile(w);
  assert.ok((await trashFile(w.deps, w.userA1, fileId)).ok);
  const listed = await listTrash(w.deps, w.userA1);
  assert.ok(listed.ok);
  const item = listed.value.find(x => x.fileId === fileId);
  assert.ok(item);
  assert.equal(item.purgeEligible, false);
  assert.ok(item.purgeBlockedBy?.includes('retention_period_active'));
  assert.deepEqual(await purgeFile(w.deps, w.userA1, fileId, 'requested early cleanup'), { ok: false, code: 'retention_period_active' });
  w.clock.now += 31 * 86_400_000;
  const eligible = await listTrash(w.deps, w.userA1);
  assert.ok(eligible.ok);
  assert.equal(eligible.value.find(x => x.fileId === fileId)?.purgeEligible, true);
  assert.ok((await purgeFile(w.deps, w.userA1, fileId, 'approved after retention')).ok);
});
