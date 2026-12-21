import { evaluateReservation } from '../policy/quota.ts';
import type { Usage } from '../policy/quota.ts';
import type { ContentPermission } from '../policy/types.ts';
import type { AlertEvent, AuditEvent, FileRecord, FolderRecord, Repo, ScanJob, UploadSessionRecord, UserRecord, VersionRecord, SessionRecord, OrgUnitRecord, QuotaProfileRecord, FolderFull, FileListItem, TrashItem, ShareRecord, AuditRow, QuarantineItem, MetricsSnapshot, FileGovernance, RetentionPolicyRecord, GroupRecord, PublicShareLinkRecord, AccessRequestRecord, CustomRoleRecord, PasswordResetRecord, DocumentTypeRecord, DocumentMetadataDefinitionRecord, DocumentTagRecord, DocumentReviewRecord, DocumentReviewStepRecord, DocumentWorkflowEventRecord, DocumentCommentRecord, DocumentSearchResult, SavedSearchRecord, DocumentExtractionJobRecord, DocumentExpiryReminderRecord, DocumentReportRecord, DocumentAISuggestionRecord } from './ports.ts';
import type { UserScope } from '../policy/access-policy.ts';

// In-memory Repo for tests and local experiments. Mirrors the semantics the PostgreSQL adapter must provide.
export class MemoryRepo implements Repo {
  users = new Map<string, UserRecord>();
  usage = new Map<string, Usage>();
  uploads = new Map<string, UploadSessionRecord>();
  folders = new Map<string, FolderRecord>();
  files = new Map<string, FileRecord>();
  versions = new Map<string, VersionRecord>();
  folderAcl = new Map<string, Set<ContentPermission>>(); // key: userId|folderId
  shares = new Map<string, Set<ContentPermission>>(); // key: userId|fileId
  auditLog: AuditEvent[] = [];
  alerts: AlertEvent[] = [];
  scanQueue: ScanJob[] = [];
  sessions = new Map<string, SessionRecord>();
  passwordResetTokens = new Map<string, PasswordResetRecord>();
  orgUnits = new Map<string, OrgUnitRecord>();
  groups = new Map<string, GroupRecord>();
  customRoles = new Map<string, CustomRoleRecord>();
  groupMembers = new Map<string, Set<string>>();
  quotaProfiles = new Map<string, QuotaProfileRecord>();
  folderDetails = new Map<string, FolderFull>();
  shareRecords = new Map<string, ShareRecord>();
  publicShareLinks = new Map<string, PublicShareLinkRecord>();
  accessRequests = new Map<string, AccessRequestRecord>();
  trashedAt = new Map<string, number>();
  favorites = new Map<string, number>();
  recent = new Map<string, { at: number; count: number }>();
  governance = new Map<string, FileGovernance>();
  retentionPolicies = new Map<string, RetentionPolicyRecord>();
  documentTypes = new Map<string, DocumentTypeRecord>();
  documentMetadataDefinitions = new Map<string, DocumentMetadataDefinitionRecord>();
  documentTags = new Map<string, DocumentTagRecord>();
  fileDocumentDetails = new Map<string, { documentTypeId: string | null; documentNumber: string | null; documentStatus: string; validUntil: number | null; archivedAt: number | null; metadata: Record<string, unknown> }>();
  documentReviews = new Map<string, DocumentReviewRecord>();
  documentReviewSteps = new Map<string, DocumentReviewStepRecord>();
  documentWorkflowEvents: DocumentWorkflowEventRecord[] = [];
  documentComments = new Map<string, DocumentCommentRecord>();
  fileTagIds = new Map<string, Set<string>>();
  savedSearches = new Map<string, SavedSearchRecord>();
  documentSearchText = new Map<string, { versionId: string; text: string; status: 'ready'|'pending'|'failed' }>();
  documentExtractionJobs = new Map<string,{fileId:string;versionId:string;attempts:number;availableAt:number;lockedUntil:number|null;status:'queued'|'processing'|'completed'|'failed'}>();
  documentExpiryReminders = new Map<string,{fileId:string;validUntil:number;leadDays:number;attempts:number;availableAt:number;lockedUntil:number|null;status:'queued'|'processing'|'sent'|'failed'}>();
  documentAISuggestions = new Map<string,DocumentAISuggestionRecord>();
  queue = new Map<string, { job: ScanJob; availableAt: number; leaseUntil: number; done: boolean }>();
  private queueSequence = 0;
  constructor(){this.retentionPolicies.set('standard',{id:'standard',name:'standard',trashDays:30,oldVersionDays:90,minVersionsKept:1,permanentDeleteAdminOnly:false,isDefault:true});}


  async getUser(id: string): Promise<UserRecord | undefined> {
    return this.users.get(id);
  }
  async findUserByEmail(email: string): Promise<UserRecord | undefined> {
    for (const u of this.users.values()) if (u.email === email) return u;
    return undefined;
  }
  async insertUser(u: UserRecord): Promise<void> {
    this.users.set(u.id, u);
    this.usage.set(u.id, { usedBytes: 0n, reservedBytes: 0n, fileCount: 0, reservedFiles: 0 });
  }
  async updateUser(u: UserRecord): Promise<void> {
    this.users.set(u.id, u);
  }

  async getUsage(userId: string): Promise<Usage> {
    return this.usage.get(userId) as Usage;
  }
  async reserveQuota(userId: string, bytes: bigint, files: 0 | 1) {
    const u = this.users.get(userId) as UserRecord;
    const usage = this.peekUsage(userId);
    const r = evaluateReservation(usage, { quotaBytes: u.quotaBytes, maxFiles: u.maxFiles }, bytes, files);
    if (r.ok) this.usage.set(userId, { ...usage, reservedBytes: usage.reservedBytes + bytes, reservedFiles: usage.reservedFiles + files });
    return r;
  }
  async releaseReservation(userId: string, bytes: bigint, files: 0 | 1): Promise<void> {
    const usage = this.peekUsage(userId);
    this.usage.set(userId, { ...usage, reservedBytes: usage.reservedBytes - bytes, reservedFiles: usage.reservedFiles - files });
  }
  async commitReservation(userId: string, bytes: bigint, files: 0 | 1): Promise<void> {
    const usage = this.peekUsage(userId);
    this.usage.set(userId, {
      usedBytes: usage.usedBytes + bytes,
      reservedBytes: usage.reservedBytes - bytes,
      fileCount: usage.fileCount + files,
      reservedFiles: usage.reservedFiles - files,
    });
  }

  async countOpenUploads(userId: string): Promise<number> {
    let n = 0;
    for (const s of this.uploads.values()) if (s.userId === userId && (s.state === 'created' || s.state === 'uploading' || s.state === 'finalizing')) n++;
    return n;
  }
  async insertUpload(s: UploadSessionRecord): Promise<void> {
    this.uploads.set(s.id, s);
  }
  async getUpload(id: string): Promise<UploadSessionRecord | undefined> {
    return this.uploads.get(id);
  }
  async updateUpload(s: UploadSessionRecord): Promise<void> {
    this.uploads.set(s.id, s);
  }
  async findUploadByVersion(versionId: string): Promise<UploadSessionRecord | undefined> {
    for (const s of this.uploads.values()) if (s.versionId === versionId) return s;
    return undefined;
  }

  async getFolder(id: string): Promise<FolderRecord | undefined> {
    return this.folders.get(id);
  }
  async folderPermissions(userId: string, folderId: string): Promise<ReadonlySet<ContentPermission>> {
    const permissions = new Set<ContentPermission>(this.folderAcl.get(`${userId}|${folderId}`) ?? []);
    for (const share of this.shareRecords.values()) {
      if (share.resourceType === 'folder' && share.resourceId === folderId && ((share.principalType ?? 'user') === 'user' ? share.principalId === userId : (this.groupMembers.get(share.principalId)?.has(userId) ?? false)) && share.revokedAt === null && (share.expiresAt === null || share.expiresAt > Date.now())) {
        for (const permission of share.permissions) permissions.add(permission);
      }
    }
    return permissions;
  }
  async sharePermissions(userId: string, fileId: string): Promise<ReadonlySet<ContentPermission>> {
    const permissions = new Set<ContentPermission>(this.shares.get(`${userId}|${fileId}`) ?? []);
    const file = this.files.get(fileId);
    for (const share of this.shareRecords.values()) {
      if (!((share.principalType ?? 'user') === 'user' ? share.principalId === userId : (this.groupMembers.get(share.principalId)?.has(userId) ?? false)) || share.revokedAt !== null || (share.expiresAt !== null && share.expiresAt <= Date.now())) continue;
      if ((share.resourceType === 'file' && share.resourceId === fileId) || (share.resourceType === 'folder' && file?.folderId === share.resourceId)) {
        for (const permission of share.permissions) permissions.add(permission);
      }
    }
    return permissions;
  }

  async insertFile(f: FileRecord): Promise<void> {
    this.files.set(f.id, f);
  }
  async getFile(id: string): Promise<FileRecord | undefined> {
    return this.files.get(id);
  }
  async updateFile(f: FileRecord): Promise<void> {
    const previous=this.files.get(f.id);
    this.files.set(f.id, f);
    if(previous&&previous.currentVersionId!==f.currentVersionId){
      const details=this.fileDocumentDetails.get(f.id);
      if(details&&['approved','rejected','in_review'].includes(details.documentStatus))this.fileDocumentDetails.set(f.id,{...details,documentStatus:'draft'});
      for(const [id,review] of this.documentReviews){
        if(review.fileId!==f.id||review.status!=='pending'||review.versionId===f.currentVersionId)continue;
        this.documentReviews.set(id,{...review,status:'cancelled',completedAt:Date.now()});
        for(const [stepId,step] of this.documentReviewSteps)if(step.reviewId===id&&step.decision==='pending')this.documentReviewSteps.set(stepId,{...step,decision:'skipped'});
        this.documentWorkflowEvents.push({id:'evt-'+Date.now()+'-'+id,reviewId:id,actorId:null,action:'cancelled',fromStatus:'pending',toStatus:'cancelled',comment:'A newer file version superseded the version under review.',occurredAt:Date.now()});
      }
    }
  }
  async insertVersion(v: VersionRecord): Promise<void> {
    this.versions.set(v.id, v);
  }
  async getVersion(id: string): Promise<VersionRecord | undefined> {
    return this.versions.get(id);
  }
  async updateVersion(v: VersionRecord): Promise<void> {
    this.versions.set(v.id, v);
  }
  async nextVersionNo(fileId: string): Promise<number> {
    let max = 0;
    for (const v of this.versions.values()) if (v.fileId === fileId && v.versionNo > max) max = v.versionNo;
    return max + 1;
  }

  async audit(e: AuditEvent): Promise<void> {
    this.auditLog.push(e);
  }
  async alert(a: AlertEvent): Promise<void> {
    this.alerts.push(a);
  }
  async enqueueScan(job: ScanJob): Promise<void> {
    this.scanQueue.push(job);
  }
  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    return fn();
  }

  // Synchronous inspection helpers for tests (not part of the Repo port).
  peekUser(id: string): UserRecord | undefined {
    return this.users.get(id);
  }
  peekUsage(id: string): Usage {
    return this.usage.get(id) as Usage;
  }
  peekUpload(id: string): UploadSessionRecord | undefined {
    return this.uploads.get(id);
  }
  peekFile(id: string): FileRecord | undefined {
    return this.files.get(id);
  }
  peekVersion(id: string): VersionRecord | undefined {
    return this.versions.get(id);
  }

  // ---- sessions
  async createSession(s:SessionRecord):Promise<void>{this.sessions.set(s.id,s);}
  async getSessionByTokenHash(hash:string):Promise<SessionRecord|undefined>{
    return [...this.sessions.values()].find(s=>s.tokenHash===hash&&s.revokedAt===null);
  }
  async getSession(id:string):Promise<SessionRecord|undefined>{return this.sessions.get(id);}
  async listSessions(userId:string):Promise<SessionRecord[]>{return [...this.sessions.values()].filter(s=>s.userId===userId).sort((a,b)=>b.createdAt-a.createdAt);}
  async touchSession(id:string,at:number):Promise<void>{const s=this.sessions.get(id);if(s)this.sessions.set(id,{...s,lastSeenAt:at});}
  async revokeSession(id:string,at:number):Promise<void>{const s=this.sessions.get(id);if(s)this.sessions.set(id,{...s,revokedAt:at});}
  async revokeUserSessions(userId:string,exceptSessionId:string|null,at:number):Promise<void>{
    for(const [id,s] of this.sessions)if(s.userId===userId&&id!==exceptSessionId&&s.revokedAt===null)this.sessions.set(id,{...s,revokedAt:at});
  }
  async insertPasswordResetToken(token:PasswordResetRecord):Promise<void>{
    for(const [id,old] of this.passwordResetTokens)if(old.userId===token.userId&&old.consumedAt===null)this.passwordResetTokens.set(id,{...old,consumedAt:token.createdAt});
    this.passwordResetTokens.set(token.id,token);
  }
  async getPasswordResetToken(tokenHash:string,now:number):Promise<PasswordResetRecord|undefined>{return [...this.passwordResetTokens.values()].find(t=>t.tokenHash===tokenHash&&t.consumedAt===null&&t.expiresAt>now);}
  async consumePasswordResetToken(tokenHash:string,now:number):Promise<string|undefined>{
    const found=[...this.passwordResetTokens.values()].find(t=>t.tokenHash===tokenHash&&t.consumedAt===null&&t.expiresAt>now);
    if(!found)return undefined;
    this.passwordResetTokens.set(found.id,{...found,consumedAt:now});
    return found.userId;
  }

  // ---- users, organisation and quota profiles
  async listUsers(scope:UserScope,q:string|undefined,limit:number,offset:number):Promise<UserRecord[]>{
    const needle=q?.trim().toLowerCase();
    return [...this.users.values()].filter(u=>{
      const visible=scope.kind==='all'||(scope.kind==='self'&&u.id===scope.userId)||(scope.kind==='managed_by'&&(u.id===scope.managerId||u.managedBy===scope.managerId));
      return visible&&(!needle||[u.email,u.firstName,u.lastName].some(v=>v.toLowerCase().includes(needle)));
    }).sort((a,b)=>a.email.localeCompare(b.email)).slice(offset,offset+limit);
  }
  async listManagedUserIds(managerId:string):Promise<string[]>{return [...this.users.values()].filter(u=>u.managedBy===managerId).map(u=>u.id);}
  async listCustomRoles(orgUnitId:string):Promise<CustomRoleRecord[]>{return [...this.customRoles.values()].filter(r=>r.orgUnitId===orgUnitId);}
  async insertCustomRole(role:CustomRoleRecord,_createdBy:string):Promise<void>{this.customRoles.set(role.id,role);}
  async assignCustomRole(userId:string,roleId:string|null,_assignedBy:string):Promise<void>{
    const user=this.users.get(userId);if(!user)return;
    const role=roleId===null?undefined:this.customRoles.get(roleId);
    this.users.set(userId,{...user,customRoleId:role?.id??null,customRoleName:role?.name??null,customPermissions:role?.permissions??[],customDenyPermissions:role?.denyPermissions??[]});
  }
  async listGroups(orgUnitId:string):Promise<GroupRecord[]>{return [...this.groups.values()].filter(g=>(g.orgUnitId??g.orgUnit)===orgUnitId);}
  async insertGroup(group:GroupRecord):Promise<void>{this.groups.set(group.id,group);}
  async listGroupMemberIds(groupId:string):Promise<string[]>{return [...(this.groupMembers.get(groupId)??new Set<string>())];}
  async setGroupMembers(groupId:string,userIds:string[]):Promise<void>{this.groupMembers.set(groupId,new Set(userIds));}
  async listOrgUnits():Promise<OrgUnitRecord[]>{return [...this.orgUnits.values()];}
  async insertOrgUnit(o:OrgUnitRecord):Promise<void>{this.orgUnits.set(o.id,o);}
  async listQuotaProfiles():Promise<QuotaProfileRecord[]>{return [...this.quotaProfiles.values()];}
  async upsertQuotaProfile(p:QuotaProfileRecord):Promise<void>{this.quotaProfiles.set(p.name,p);}

  // ---- folders
  async insertFolder(f:{id:string;parentId:string|null;ownerId:string;name:string}):Promise<void>{
    const parent=f.parentId?this.folderDetails.get(f.parentId):undefined;
    if(f.parentId!==null&&(!parent||parent.ownerId!==f.ownerId))throw new Error('invalid parent');
    const detail:FolderFull={id:f.id,parentId:f.parentId,ownerId:f.ownerId,name:f.name,pathIds:parent?parent.pathIds+f.id+'/':'/'+f.id+'/'};
    this.folderDetails.set(f.id,detail);this.folders.set(f.id,{id:f.id,ownerId:f.ownerId});
  }
  async getFolderFull(id:string):Promise<FolderFull|undefined>{return this.folderDetails.get(id);}
  async listChildFolders(parentId:string|null,ownerId:string):Promise<FolderFull[]>{
    return [...this.folderDetails.values()].filter(f=>f.parentId===parentId&&f.ownerId===ownerId).sort((a,b)=>a.name.localeCompare(b.name));
  }
  async renameFolder(id:string,name:string):Promise<void>{const f=this.folderDetails.get(id);if(f)this.folderDetails.set(id,{...f,name});}
  async moveFolder(id:string,newParentId:string|null):Promise<void>{
    const f=this.folderDetails.get(id);if(!f)throw new Error('folder not found');
    const p=newParentId?this.folderDetails.get(newParentId):undefined;
    if(newParentId!==null&&(!p||p.ownerId!==f.ownerId||p.pathIds.startsWith(f.pathIds)))throw new Error('invalid parent');
    const old=f.pathIds,newPath=p?p.pathIds+id+'/':'/'+id+'/';
    for(const [key,item] of this.folderDetails)if(item.pathIds===old||item.pathIds.startsWith(old))this.folderDetails.set(key,{...item,pathIds:newPath+item.pathIds.slice(old.length)});
    this.folderDetails.set(id,{...(this.folderDetails.get(id) as FolderFull),parentId:newParentId});
  }
  async countFolderContents(id:string):Promise<number>{
    const children=[...this.folderDetails.values()].filter(f=>f.parentId===id).length;
    const files=[...this.files.values()].filter(f=>f.folderId===id&&f.status!=='trashed').length;
    return children+files;
  }
  async deleteFolder(id:string):Promise<void>{this.folderDetails.delete(id);this.folders.delete(id);}

  // ---- files, versions and trash
  private fileItem(f:FileRecord):FileListItem{
    const versions=[...this.versions.values()].filter(v=>v.fileId===f.id);
    const current=versions.find(v=>v.id===f.currentVersionId);
    return {id:f.id,name:f.name,ownerId:f.ownerId,folderId:f.folderId,status:f.status,currentVersionId:f.currentVersionId,
      sizeBytes:current?.sizeBytes??null,scanState:current?.scanState??null,versionCount:versions.length,updatedAt:this.trashedAt.get(f.id)??0};
  }
  async listFiles(folderId:string):Promise<FileListItem[]>{return [...this.files.values()].filter(f=>f.folderId===folderId&&f.status==='active').map(f=>this.fileItem(f));}
  async setFavorite(userId:string,fileId:string,enabled:boolean,at:number):Promise<void>{const key=userId+'|'+fileId;if(enabled)this.favorites.set(key,at);else this.favorites.delete(key);}
  async listFavorites(userId:string):Promise<FileListItem[]>{return [...this.favorites.keys()].filter(k=>k.startsWith(userId+'|')).map(k=>this.files.get(k.slice(userId.length+1))).filter((f):f is FileRecord=>!!f&&f.status==='active').map(f=>this.fileItem(f)).sort((a,b)=>(this.favorites.get(userId+'|'+b.id)??0)-(this.favorites.get(userId+'|'+a.id)??0));}
  async recordRecent(userId:string,fileId:string,at:number):Promise<void>{const key=userId+'|'+fileId,old=this.recent.get(key);this.recent.set(key,{at,count:(old?.count??0)+1});}
  async listRecent(userId:string,limit:number):Promise<FileListItem[]>{return [...this.recent.entries()].filter(([k])=>k.startsWith(userId+'|')).sort((a,b)=>b[1].at-a[1].at).slice(0,limit).map(([k])=>this.files.get(k.slice(userId.length+1))).filter((f):f is FileRecord=>!!f&&f.status==='active').map(f=>this.fileItem(f));}

  async listSharedFolders(userId:string):Promise<FolderFull[]>{
    const ids=new Set([...this.shareRecords.values()].filter(s=>s.resourceType==='folder'&&((s.principalType??'user')==='user'?s.principalId===userId:(this.groupMembers.get(s.principalId)?.has(userId)??false))&&s.revokedAt===null&&(s.expiresAt===null||s.expiresAt>Date.now())&&(s.permissions.includes('VIEW')||s.permissions.includes('UPLOAD'))).map(s=>s.resourceId));
    return [...ids].map(id=>this.folderDetails.get(id)).filter((f):f is FolderFull=>!!f);
  }
  async listSharedFiles(userId:string):Promise<FileListItem[]>{
    const grants=[...this.shareRecords.values()].filter(s=>((s.principalType??'user')==='user'?s.principalId===userId:(this.groupMembers.get(s.principalId)?.has(userId)??false))&&s.revokedAt===null&&(s.expiresAt===null||s.expiresAt>Date.now())&&s.permissions.includes('VIEW'));
    const ids=new Set<string>();
    for(const s of grants){if(s.resourceType==='file')ids.add(s.resourceId);else for(const f of this.files.values())if(f.folderId===s.resourceId)ids.add(f.id);}
    return [...ids].map(id=>this.files.get(id)).filter((f):f is FileRecord=>!!f&&f.status==='active').map(f=>this.fileItem(f));
  }
  async searchFiles(ownerIds:string[]|null,q:string,limit:number):Promise<FileListItem[]>{
    const n=q.toLowerCase();return [...this.files.values()].filter(f=>f.status==='active'&&f.name.toLowerCase().includes(n)&&(ownerIds===null||ownerIds.includes(f.ownerId))).slice(0,limit).map(f=>this.fileItem(f));
  }
  async listVersions(fileId:string):Promise<VersionRecord[]>{return [...this.versions.values()].filter(v=>v.fileId===fileId).sort((a,b)=>b.versionNo-a.versionNo);}
  async trashFile(id:string,at:number):Promise<void>{const f=this.files.get(id);if(f){this.files.set(id,{...f,status:'trashed'});this.trashedAt.set(id,at);}}
  async restoreFile(id:string):Promise<void>{const f=this.files.get(id);if(f){this.files.set(id,{...f,status:'active'});this.trashedAt.delete(id);}}
  async listTrash(ownerIds:string[]|null):Promise<TrashItem[]>{
    return [...this.files.values()].filter(f=>f.status==='trashed'&&(ownerIds===null||ownerIds.includes(f.ownerId))).map(f=>({fileId:f.id,name:f.name,ownerId:f.ownerId,trashedAt:this.trashedAt.get(f.id)??0,sizeBytes:[...this.versions.values()].filter(v=>v.fileId===f.id).reduce((n,v)=>n+v.sizeBytes,0n)}));
  }
  async getTrashItem(id:string):Promise<TrashItem|undefined>{
    const f=this.files.get(id);if(!f||f.status!=='trashed')return undefined;
    return {fileId:f.id,name:f.name,ownerId:f.ownerId,trashedAt:this.trashedAt.get(id)??0,sizeBytes:[...this.versions.values()].filter(v=>v.fileId===id).reduce((n,v)=>n+v.sizeBytes,0n)};
  }
  async purgeFile(id:string,allowAdminOnly=false):Promise<{blobKeys:string[]}> {
    const f=this.files.get(id);if(!f)return {blobKeys:[]};
    const g=await this.getFileGovernance(id);if(g?.legalHold|| (g?.permanentDeleteAdminOnly&&!allowAdminOnly))throw new Error('retention prevents purge');
    const vs=[...this.versions.values()].filter(v=>v.fileId===id);
    const u=this.usage.get(f.ownerId);if(u)this.usage.set(f.ownerId,{...u,usedBytes:u.usedBytes-vs.filter(v=>v.scanState==='clean').reduce((n,v)=>n+v.sizeBytes,0n),fileCount:Math.max(0,u.fileCount-(vs.some(v=>v.scanState==='clean')?1:0))});
    for(const v of vs)this.versions.delete(v.id);this.files.delete(id);this.trashedAt.delete(id);
    return {blobKeys:vs.map(v=>v.blobKey)};
  }
  async listPurgeableTrash(now:number,limit:number):Promise<string[]>{
    const out:string[]=[];for(const [id,at] of this.trashedAt){const g=await this.getFileGovernance(id);if(g&&!g.legalHold&&!g.permanentDeleteAdminOnly&&now-at>=g.trashDays*86_400_000){out.push(id);if(out.length>=limit)break;}}return out;
  }

  // ---- shares
  async insertShare(s:ShareRecord):Promise<void>{this.shareRecords.set(s.id,s);}
  async getShare(id:string):Promise<ShareRecord|undefined>{return this.shareRecords.get(id);}
  async listShares(resourceType:'file'|'folder',resourceId:string):Promise<ShareRecord[]>{return [...this.shareRecords.values()].filter(s=>s.resourceType===resourceType&&s.resourceId===resourceId);}
  async revokeShare(id:string,at:number):Promise<void>{const s=this.shareRecords.get(id);if(s)this.shareRecords.set(id,{...s,revokedAt:at});}
  async insertPublicShareLink(link:PublicShareLinkRecord):Promise<void>{this.publicShareLinks.set(link.id,link);}
  async getPublicShareLinkByTokenHash(tokenHash:string):Promise<PublicShareLinkRecord|undefined>{return [...this.publicShareLinks.values()].find(x=>x.tokenHash===tokenHash);}
  async listPublicShareLinks(fileId:string):Promise<PublicShareLinkRecord[]>{return [...this.publicShareLinks.values()].filter(x=>x.fileId===fileId);}
  async getPublicShareLink(id:string):Promise<PublicShareLinkRecord|undefined>{return this.publicShareLinks.get(id);}
  async revokePublicShareLink(id:string,at:number):Promise<void>{const link=this.publicShareLinks.get(id);if(link)this.publicShareLinks.set(id,{...link,revokedAt:at});}
  async insertAccessRequest(request:AccessRequestRecord):Promise<void>{this.accessRequests.set(request.id,request);}
  async getAccessRequest(id:string):Promise<AccessRequestRecord|undefined>{return this.accessRequests.get(id);}
  async listAccessRequests(ownerIds:string[]|null,requesterId:string|null,limit:number):Promise<AccessRequestRecord[]>{
    return [...this.accessRequests.values()].filter(r=>(ownerIds===null||ownerIds.includes(r.ownerId))||(requesterId!==null&&r.requesterId===requesterId)).sort((a,b)=>b.createdAt-a.createdAt).slice(0,limit);
  }
  async decideAccessRequest(id:string,status:'approved'|'denied',decidedBy:string,at:number):Promise<boolean>{
    const request=this.accessRequests.get(id);if(request?.status!=='pending')return false;this.accessRequests.set(id,{...request,status,decidedBy,decidedAt:at});return true;
  }

  // ---- audit, quarantine and metrics
  async listAudit(actorIds:string[]|null,limit:number,beforeId:string|null):Promise<AuditRow[]>{
    return this.auditLog.map((e,i)=>({id:String(i+1),at:e.at,actorId:e.actorId,action:e.action,resourceType:e.resourceType??null,resourceId:e.resourceId??null,outcome:e.outcome,metadata:e.metadata??{}}))
      .filter(e=>(actorIds===null||(e.actorId!==null&&actorIds.includes(e.actorId)))&&(beforeId===null||BigInt(e.id)<BigInt(beforeId))).slice(-limit).reverse();
  }
  async listQuarantine(ownerIds:string[]|null,limit:number):Promise<QuarantineItem[]>{
    const out:QuarantineItem[]=[];for(const v of this.versions.values()){if(!['quarantined','scanning','rejected','failed'].includes(v.scanState))continue;const f=this.files.get(v.fileId);if(f&&(ownerIds===null||ownerIds.includes(f.ownerId)))out.push({versionId:v.id,fileId:f.id,fileName:f.name,ownerId:f.ownerId,scanState:v.scanState,rejectReason:v.rejectReason,sizeBytes:v.sizeBytes,detectedMime:v.detectedMime??null});}
    return out.slice(0,limit);
  }
  async metrics():Promise<MetricsSnapshot>{
    const vs=[...this.versions.values()];return {openUploads:[...this.uploads.values()].filter(s=>['created','uploading','finalizing'].includes(s.state)).length,
      queuedScanJobs:[...this.scanQueue].length,quarantinedVersions:vs.filter(v=>v.scanState==='quarantined').length,rejectedVersions:vs.filter(v=>v.scanState==='rejected').length,
      failedVersions:vs.filter(v=>v.scanState==='failed').length,activeUsers:[...this.users.values()].filter(u=>u.status==='active').length,
      activeFiles:[...this.files.values()].filter(f=>f.status==='active').length,usedBytes:[...this.usage.values()].reduce((n,u)=>n+u.usedBytes,0n)};
  }

  // ---- queue and maintenance
  async claimScanJobs(limit:number,now:number,leaseMs:number):Promise<{id:string;job:ScanJob}[]>{
    const out:{id:string;job:ScanJob}[]=[];
    for(const [id,q] of this.queue){if(out.length>=limit)break;if(!q.done&&q.availableAt<=now&&q.leaseUntil<=now){q.leaseUntil=now+leaseMs;out.push({id,job:q.job});}}
    while(out.length<limit&&this.scanQueue.length){const job=this.scanQueue.shift() as ScanJob;const id=String(++this.queueSequence);this.queue.set(id,{job,availableAt:now,leaseUntil:now+leaseMs,done:false});out.push({id,job});}
    return out;
  }
  async completeScanJob(id:string):Promise<void>{const q=this.queue.get(id);if(q)q.done=true;}
  async listUploadsForUser(userId:string):Promise<UploadSessionRecord[]>{return [...this.uploads.values()].filter(s=>s.userId===userId&&!['finalized','failed','expired','cancelled'].includes(s.state));}
  async listExpiredUploads(now:number,limit:number):Promise<UploadSessionRecord[]>{return [...this.uploads.values()].filter(s=>(s.state==='created'||s.state==='uploading')&&s.expiresAt<=now).slice(0,limit);}
  async listCompleteUploads(limit:number):Promise<UploadSessionRecord[]>{return [...this.uploads.values()].filter(s=>s.state==='uploading'&&s.offset===s.expectedSize).slice(0,limit);}


  async getFileGovernance(id:string):Promise<FileGovernance|undefined>{
    if(!this.files.has(id))return undefined;
    const stored=this.governance.get(id);
    const policy=stored?.retentionPolicyId===null||stored?.retentionPolicyId===undefined
      ? [...this.retentionPolicies.values()].find(x=>x.isDefault)
      : [...this.retentionPolicies.values()].find(x=>x.id===stored.retentionPolicyId||x.name===stored.retentionPolicyId);
    const p=policy??{name:'standard',trashDays:30,oldVersionDays:90,minVersionsKept:1,permanentDeleteAdminOnly:false,isDefault:true};
    return {legalHold:stored?.legalHold??false,hasImmutableVersions:false,retentionPolicyId:stored?.retentionPolicyId??null,
      retentionPolicyName:p.name,trashDays:p.trashDays,oldVersionDays:p.oldVersionDays,minVersionsKept:p.minVersionsKept,
      permanentDeleteAdminOnly:p.permanentDeleteAdminOnly};
  }
  async setLegalHold(id:string,enabled:boolean,_actorId:string,_reason:string,_at:number):Promise<void>{
    const g=await this.getFileGovernance(id);if(!g)throw new Error('file not found');this.governance.set(id,{...g,legalHold:enabled});
  }
  async setFileRetentionPolicy(id:string,policyId:string|null):Promise<void>{
    const g=await this.getFileGovernance(id);if(!g)throw new Error('file not found');
    const p=policyId===null?[...this.retentionPolicies.values()].find(x=>x.isDefault):[...this.retentionPolicies.values()].find(x=>x.id===policyId||x.name===policyId);
    if(!p)throw new Error('retention policy not found');
    this.governance.set(id,{...g,retentionPolicyId:policyId});
  }
  async listRetentionPolicies():Promise<RetentionPolicyRecord[]>{return [...this.retentionPolicies.values()];}
  async upsertRetentionPolicy(p:RetentionPolicyRecord):Promise<void>{
    if(p.isDefault)for(const [k,v] of this.retentionPolicies)this.retentionPolicies.set(k,{...v,isDefault:false});
    this.retentionPolicies.set(p.name,{...p,id:p.id??p.name});
  }
  async listPurgeableVersions(now:number,limit:number):Promise<string[]>{
    const out:string[]=[];
    for(const [fileId,file] of this.files){
      const g=await this.getFileGovernance(fileId);if(!g||g.legalHold||g.permanentDeleteAdminOnly)continue;
      const versions=[...this.versions.values()].filter(v=>v.fileId===fileId).sort((a,b)=>b.versionNo-a.versionNo);
      for(const v of versions.slice(g.minVersionsKept)){
        if(v.id===file.currentVersionId)continue;
        const createdAt=v.createdAt??0;
        if(createdAt===0||now-createdAt<g.oldVersionDays*86_400_000||(v.immutableUntil!==null&&v.immutableUntil!==undefined&&v.immutableUntil>now))continue;
        out.push(v.id);if(out.length>=limit)return out;
      }
    }
    return out;
  }
  async purgeVersion(id:string,allowAdminOnly=false,now=Date.now()):Promise<{blobKey:string;sizeBytes:bigint}|null>{
    const v=this.versions.get(id);if(!v)return null;
    const f=this.files.get(v.fileId);if(!f||f.currentVersionId===id)return null;
    const g=await this.getFileGovernance(f.id);if(!g||g.legalHold||(g.permanentDeleteAdminOnly&&!allowAdminOnly)||(v.immutableUntil!==null&&v.immutableUntil!==undefined&&v.immutableUntil>now))return null;
    const cleanSiblings=[...this.versions.values()].filter(x=>x.fileId===f.id&&x.scanState==='clean');
    if(v.scanState==='clean'&&cleanSiblings.length<=g.minVersionsKept)return null;
    this.versions.delete(id);
    const u=this.usage.get(f.ownerId);if(u&&v.scanState==='clean')this.usage.set(f.ownerId,{...u,usedBytes:u.usedBytes-v.sizeBytes});
    return {blobKey:v.blobKey,sizeBytes:v.sizeBytes};
  }


  async setVersionImmutableUntil(id:string,until:number|null):Promise<void>{
    const v=this.versions.get(id);if(!v)throw new Error('version not found');this.versions.set(id,{...v,immutableUntil:until});
  }

  async listDocumentTypes(orgUnitId:string|null):Promise<DocumentTypeRecord[]>{
    return [...this.documentTypes.values()].filter(x=>x.isActive&&(orgUnitId===null||x.orgUnitId===null||x.orgUnitId===orgUnitId)).sort((a,b)=>a.name.localeCompare(b.name));
  }
  async saveDocumentType(t:DocumentTypeRecord):Promise<void>{
    const existing=[...this.documentTypes.values()].find(x=>x.orgUnitId===t.orgUnitId&&x.code===t.code);
    this.documentTypes.set(existing?.id??t.id,{...t,id:existing?.id??t.id});
  }
  async listDocumentMetadataDefinitions(typeId:string):Promise<DocumentMetadataDefinitionRecord[]>{
    return [...this.documentMetadataDefinitions.values()].filter(x=>x.documentTypeId===typeId).sort((a,b)=>a.sortOrder-b.sortOrder);
  }
  async saveDocumentMetadataDefinition(d:DocumentMetadataDefinitionRecord):Promise<void>{
    const existing=[...this.documentMetadataDefinitions.values()].find(x=>x.documentTypeId===d.documentTypeId&&x.fieldKey===d.fieldKey);
    this.documentMetadataDefinitions.set(existing?.id??d.id,{...d,id:existing?.id??d.id});
  }
  async listDocumentTags(orgUnitId:string|null):Promise<DocumentTagRecord[]>{
    return [...this.documentTags.values()].filter(x=>orgUnitId===null||x.orgUnitId===null||x.orgUnitId===orgUnitId).sort((a,b)=>a.normalizedName.localeCompare(b.normalizedName));
  }
  async saveDocumentTag(t:DocumentTagRecord):Promise<void>{
    const byId=this.documentTags.get(t.id);const existing=byId??[...this.documentTags.values()].find(x=>x.orgUnitId===t.orgUnitId&&x.normalizedName===t.normalizedName);
    this.documentTags.set(existing?.id??t.id,{...t,id:existing?.id??t.id});
  }
  async setFileDocumentDetails(fileId:string,typeId:string|null,number:string|null,status:string,validUntil:number|null,metadata:Record<string,unknown>):Promise<void>{
    if(!this.files.has(fileId))throw new Error('file not found');
    const previous=this.fileDocumentDetails.get(fileId);this.fileDocumentDetails.set(fileId,{documentTypeId:typeId,documentNumber:number,documentStatus:status,validUntil,archivedAt:status==='archived'?(previous?.archivedAt??Date.now()):null,metadata:{...metadata}});
  }
  async assignDocumentNumber(fileId:string,typeId:string):Promise<string>{
    const t=this.documentTypes.get(typeId);if(!t||!t.isActive)throw new Error('document type not found');
    const f=this.files.get(fileId);if(!f||f.status!=='active')throw new Error('file not found');
    const existing=this.fileDocumentDetails.get(fileId);if(existing?.documentNumber)throw new Error('document number already assigned');
    const number=t.numberingPrefix+String(t.numberingNext).padStart(t.numberingWidth,'0');
    this.documentTypes.set(typeId,{...t,numberingNext:t.numberingNext+1});
    const old=this.fileDocumentDetails.get(fileId)??{documentTypeId:null,documentNumber:null,documentStatus:'draft',validUntil:null,archivedAt:null,metadata:{}};
    this.fileDocumentDetails.set(fileId,{...old,documentTypeId:typeId,documentNumber:number});
    return number;
  }
  async attachFileDocumentTags(fileId:string,tagIds:string[],actorId:string):Promise<void>{
    const selected=new Set(tagIds);for(const id of selected)if(!this.documentTags.has(id))throw new Error('tag not found');
    this.fileTagIds.set(fileId,selected);
  }
  async listFileDocumentTags(fileId:string):Promise<DocumentTagRecord[]>{
    return [...(this.fileTagIds.get(fileId)??[])].map(id=>this.documentTags.get(id)).filter((x):x is DocumentTagRecord=>Boolean(x));
  }
  async addDocumentComment(d:DocumentCommentRecord):Promise<void>{this.documentComments.set(d.id,d);}
  async listDocumentComments(fileId:string):Promise<DocumentCommentRecord[]>{return [...this.documentComments.values()].filter(x=>x.fileId===fileId).sort((a,b)=>a.createdAt-b.createdAt);}
  async listFileDocumentDetails(fileId:string){
    return this.fileDocumentDetails.get(fileId);
  }
  async insertDocumentReview(review:DocumentReviewRecord,steps:DocumentReviewStepRecord[]):Promise<void>{
    if([...this.documentReviews.values()].some(x=>x.fileId===review.fileId&&x.status==='pending'))throw Object.assign(new Error('review already pending'),{code:'23505'});
    this.documentReviews.set(review.id,review);for(const s of steps)this.documentReviewSteps.set(s.id,s);
  }
  async getDocumentReview(id:string):Promise<DocumentReviewRecord|undefined>{return this.documentReviews.get(id);}
  async listDocumentReviews(fileId:string,reviewerId:string|null){
    return [...this.documentReviews.values()].filter(r=>r.fileId===fileId&&(!reviewerId||[...this.documentReviewSteps.values()].some(s=>s.reviewId===r.id&&s.reviewerId===reviewerId)))
      .sort((a,b)=>a.submittedAt-b.submittedAt).map(review=>({review,steps:[...this.documentReviewSteps.values()].filter(s=>s.reviewId===review.id).sort((a,b)=>a.stepNo-b.stepNo),
        events:this.documentWorkflowEvents.filter(e=>e.reviewId===review.id).sort((a,b)=>a.occurredAt-b.occurredAt)}));
  }
  async listAssignedDocumentReviews(reviewerId:string){
    return [...this.documentReviews.values()].filter(r=>r.status==='pending'&&[...this.documentReviewSteps.values()].some(s=>s.reviewId===r.id&&s.reviewerId===reviewerId&&s.stepNo===r.currentStep&&s.decision==='pending'))
      .sort((a,b)=>(a.dueAt??Number.MAX_SAFE_INTEGER)-(b.dueAt??Number.MAX_SAFE_INTEGER)).map(review=>({review,fileName:this.files.get(review.fileId)?.name??'',
        steps:[...this.documentReviewSteps.values()].filter(s=>s.reviewId===review.id).sort((a,b)=>a.stepNo-b.stepNo),events:this.documentWorkflowEvents.filter(e=>e.reviewId===review.id).sort((a,b)=>a.occurredAt-b.occurredAt)}));
  }
  async reassignDocumentReviewStep(reviewId:string,stepNo:number,reviewerId:string,comment:string|null):Promise<boolean>{
    const review=this.documentReviews.get(reviewId);if(!review||review.status!=='pending'||review.currentStep!==stepNo)return false;
    const step=[...this.documentReviewSteps.values()].find(s=>s.reviewId===reviewId&&s.stepNo===stepNo&&s.decision==='pending');if(!step)return false;
    if([...this.documentReviewSteps.values()].some(s=>s.reviewId===reviewId&&s.stepNo===stepNo&&s.reviewerId===reviewerId&&s.id!==step.id))return false;
    this.documentReviewSteps.set(step.id,{...step,reviewerId,comment,decision:'pending',decidedAt:null});return true;
  }
  async decideDocumentReviewStep(reviewId:string,reviewerId:string,decision:'approved'|'rejected',comment:string|null,at:number):Promise<boolean>{
    const review=this.documentReviews.get(reviewId);if(!review||review.status!=='pending')return false;
    const current=[...this.documentReviewSteps.values()].find(s=>s.reviewId===reviewId&&s.reviewerId===reviewerId&&s.stepNo===review.currentStep&&s.decision==='pending');
    if(!current)return false;
    this.documentReviewSteps.set(current.id,{...current,decision,comment,decidedAt:at});
    if(decision==='rejected'){
      this.documentReviews.set(reviewId,{...review,status:'rejected',completedAt:at});
      const detail=this.fileDocumentDetails.get(review.fileId);if(detail)this.fileDocumentDetails.set(review.fileId,{...detail,documentStatus:'rejected'});
      for(const s of this.documentReviewSteps.values())if(s.reviewId===reviewId&&s.decision==='pending')this.documentReviewSteps.set(s.id,{...s,decision:'skipped'});
    }else{
      const pending=[...this.documentReviewSteps.values()].some(s=>s.reviewId===reviewId&&s.stepNo===review.currentStep&&s.decision==='pending');
      if(!pending){
        const next=[...this.documentReviewSteps.values()].filter(s=>s.reviewId===reviewId&&s.stepNo>review.currentStep).reduce<number|null>((n,s)=>n===null||s.stepNo<n?s.stepNo:n,null);
        if(next===null){
          this.documentReviews.set(reviewId,{...review,status:'approved',completedAt:at});
          const detail=this.fileDocumentDetails.get(review.fileId);if(detail)this.fileDocumentDetails.set(review.fileId,{...detail,documentStatus:'approved'});
        }else this.documentReviews.set(reviewId,{...review,currentStep:next});
      }
    }
    return true;
  }
  async appendDocumentWorkflowEvent(e:DocumentWorkflowEventRecord):Promise<void>{this.documentWorkflowEvents.push(e);}
  async searchDocuments(ownerIds:string[]|null,query:string,filters:{typeId?:string;status?:string;tagId?:string;ownerId?:string;orgUnitId?:string;from?:number;to?:number;metadataKey?:string;metadataValue?:string},limit:number):Promise<DocumentSearchResult[]>{
    const q=query.trim().toLocaleLowerCase();const out:DocumentSearchResult[]=[];
    for(const f of this.files.values()){
      if(f.status!=='active'||(ownerIds!==null&&!ownerIds.includes(f.ownerId))||(filters.ownerId&&filters.ownerId!==f.ownerId))continue;
      const owner=this.users.get(f.ownerId);if(filters.orgUnitId&&owner?.orgUnitId!==filters.orgUnitId)continue;
      const details=this.fileDocumentDetails.get(f.id)??{documentTypeId:null,documentNumber:null,documentStatus:'draft',validUntil:null,archivedAt:null,metadata:{}};
      if(filters.typeId&&details.documentTypeId!==filters.typeId)continue;
      if(filters.status&&details.documentStatus!==filters.status)continue;
      if(filters.metadataKey){const definition=[...this.documentMetadataDefinitions.values()].find(d=>d.documentTypeId===details.documentTypeId&&d.fieldKey===filters.metadataKey&&d.isSearchable);if(!definition)continue;const metadataValue=details.metadata[filters.metadataKey];if(metadataValue===undefined||metadataValue===null||!String(metadataValue).toLocaleLowerCase().includes((filters.metadataValue??'').toLocaleLowerCase()))continue;}
      if(filters.from!==undefined&&f.currentVersionId&&((this.versions.get(f.currentVersionId)?.createdAt??0)<filters.from))continue;
      if(filters.to!==undefined&&f.currentVersionId&&((this.versions.get(f.currentVersionId)?.createdAt??0)>filters.to))continue;
      const ids=this.fileTagIds.get(f.id)??new Set<string>();if(filters.tagId&&!ids.has(filters.tagId))continue;
      const idx=this.documentSearchText.get(f.id);const indexed=!!idx&&idx.versionId===f.currentVersionId&&idx.status==='ready';const hay=(f.name+' '+JSON.stringify(details.metadata)+' '+(indexed?idx.text:'')).toLocaleLowerCase();
      if(q&&!hay.includes(q))continue;
      const v=f.currentVersionId?this.versions.get(f.currentVersionId):undefined;
      const tagNames=[...ids].map(id=>this.documentTags.get(id)?.name).filter((x):x is string=>Boolean(x));
      out.push({file:{id:f.id,name:f.name,ownerId:f.ownerId,folderId:f.folderId,status:f.status,currentVersionId:f.currentVersionId,sizeBytes:v?.sizeBytes??null,scanState:v?.scanState??null,
        versionCount:[...this.versions.values()].filter(x=>x.fileId===f.id).length,updatedAt:v?.createdAt??0},
        documentTypeName:details.documentTypeId?this.documentTypes.get(details.documentTypeId)?.name??null:null,documentNumber:details.documentNumber,
        documentStatus:details.documentStatus,validUntil:details.validUntil,snippet:indexed&&q?idx.text.slice(Math.max(0,idx.text.toLocaleLowerCase().indexOf(q)-60),idx.text.toLocaleLowerCase().indexOf(q)+180):'',tagNames});
    }
    return out.sort((a,b)=>b.file.updatedAt-a.file.updatedAt).slice(0,limit);
  }
  async saveSearch(s:SavedSearchRecord):Promise<void>{
    const existing=[...this.savedSearches.values()].find(x=>x.ownerId===s.ownerId&&x.name===s.name);
    this.savedSearches.set(existing?.id??s.id,{...s,id:existing?.id??s.id});
  }
  async saveDocumentAISuggestion(s:DocumentAISuggestionRecord):Promise<void>{
    if(this.files.get(s.fileId)?.currentVersionId===s.versionId)this.documentAISuggestions.set(s.fileId,s);
  }
  async getDocumentAISuggestion(fileId:string):Promise<DocumentAISuggestionRecord|undefined>{
    const s=this.documentAISuggestions.get(fileId);return s&&this.files.get(fileId)?.currentVersionId===s.versionId?s:undefined;
  }
  async expireDocuments(now:number):Promise<number>{
    let count=0;
    for(const [id,d] of this.fileDocumentDetails){const f=this.files.get(id);if(f?.status==='active'&&d.validUntil!==null&&d.validUntil<=now&&['draft','approved'].includes(d.documentStatus)){this.fileDocumentDetails.set(id,{...d,documentStatus:'expired'});count++;}}
    return count;
  }
  async getDocumentReport(ownerIds:string[]|null,filters:{from:number;to:number;orgUnitId?:string},now:number):Promise<DocumentReportRecord>{
    const scoped=(id:string)=>ownerIds===null||ownerIds.includes(id);
    const inRange=(at:number)=>at>=filters.from&&at<=filters.to;
    const scopedFiles=[...this.files.values()].filter(f=>f.status==='active'&&scoped(f.ownerId)&&inRange(this.versions.get(f.currentVersionId??'')?.createdAt??0)&&(!filters.orgUnitId||this.users.get(f.ownerId)?.orgUnitId===filters.orgUnitId));
    const users=[...this.users.values()].filter(u=>u.status==='active'&&scoped(u.id)&&(!filters.orgUnitId||u.orgUnitId===filters.orgUnitId));
    let storage=0n;let quota=0n;for(const u of users){storage+=this.usage.get(u.id)?.usedBytes??0n;quota+=u.quotaBytes??0n;}
    const audit=this.auditLog.filter(a=>inRange(a.at)&&(a.actorId===null?ownerIds===null:scoped(a.actorId)));
    const uploads=audit.filter(a=>a.action.toLowerCase().includes('upload')).length;
    const downloads=audit.filter(a=>a.action.toLowerCase().includes('download')).length;
    const shares=[...this.shareRecords.values()].filter(s=>inRange(s.createdAt)&&scoped(s.createdBy)).length;
    const quarantined=[...this.versions.values()].filter(v=>['quarantined','rejected','failed'].includes(v.scanState)&&inRange(v.createdAt??0)&&scoped(this.files.get(v.fileId)?.ownerId??''));
    const reviewBacklog=[...this.documentReviews.values()].filter(r=>r.status==='pending'&&scoped(this.files.get(r.fileId)?.ownerId??'')&&(!filters.orgUnitId||this.users.get(this.files.get(r.fileId)?.ownerId??'')?.orgUnitId===filters.orgUnitId)).length;
    const expiring=[...this.fileDocumentDetails.entries()].filter(([id,d])=>{const f=this.files.get(id);return f?.status==='active'&&scoped(f.ownerId)&&(!filters.orgUnitId||this.users.get(f.ownerId)?.orgUnitId===filters.orgUnitId)&&d.validUntil!==null&&d.validUntil>=now&&d.validUntil<=now+30*86_400_000;}).length;
    const countBy=(key:(f:FileRecord)=>string)=>{const map=new Map<string,number>();for(const f of scopedFiles){const k=key(f);map.set(k,(map.get(k)??0)+1);}return [...map].map(([label,count])=>({label,count})).sort((a,b)=>b.count-a.count).slice(0,20);};
    const activityMap=new Map<string,{day:string;uploads:number;downloads:number;shares:number;events:number}>();
    for(const a of audit){const day=new Date(a.at).toISOString().slice(0,10);const row=activityMap.get(day)??{day,uploads:0,downloads:0,shares:0,events:0};row.events++;if(a.action.toLowerCase().includes('upload'))row.uploads++;if(a.action.toLowerCase().includes('download'))row.downloads++;if(a.action.toLowerCase().includes('share'))row.shares++;activityMap.set(day,row);}
    return {generatedAt:now,from:filters.from,to:filters.to,totals:{activeDocuments:scopedFiles.length,activeUsers:users.length,storageBytes:storage.toString(),quotaBytes:quota.toString(),quotaUsagePercent:quota>0n?Number(storage*10000n/quota)/100:null,uploads,downloads,shares,auditEvents:audit.length,quarantinedVersions:quarantined.length,reviewBacklog,expiringDocuments:expiring},
      byType:countBy(f=>{const d=this.fileDocumentDetails.get(f.id);return d?.documentTypeId?this.documentTypes.get(d.documentTypeId)?.name??'نامشخص':'بدون نوع';}),
      byOrgUnit:countBy(f=>this.users.get(f.ownerId)?.orgUnit??'بدون واحد'),activity:[...activityMap.values()].sort((a,b)=>a.day.localeCompare(b.day))};
  }
  async enqueueDocumentExpiryReminders(now:number):Promise<void>{
    for(const [fileId,d] of this.fileDocumentDetails){
      const f=this.files.get(fileId);if(f?.status!=='active'||d.validUntil===null||d.documentStatus==='archived'||d.documentStatus==='expired'||d.validUntil<=now)continue;
      for(const leadDays of [30,7,1]){
        const start=now+(leadDays-1)*86_400_000;const end=now+leadDays*86_400_000;
        if(d.validUntil>start&&d.validUntil<=end){
          const key=fileId+'|'+d.validUntil+'|'+leadDays;
          if(!this.documentExpiryReminders.has(key))this.documentExpiryReminders.set(key,{fileId,validUntil:d.validUntil,leadDays,attempts:0,availableAt:now,lockedUntil:null,status:'queued'});
        }
      }
    }
  }
  async claimDocumentExpiryReminders(limit:number,now:number,leaseMs:number):Promise<DocumentExpiryReminderRecord[]>{
    const out:DocumentExpiryReminderRecord[]=[];
    for(const [key,r] of this.documentExpiryReminders){
      if(out.length>=limit)break;if(!['queued','processing'].includes(r.status)||r.availableAt>now||(r.lockedUntil!==null&&r.lockedUntil>now))continue;
      const f=this.files.get(r.fileId);const u=f?this.users.get(f.ownerId):undefined;if(!f||!u)continue;
      const next={...r,status:'processing' as const,attempts:r.attempts+1,lockedUntil:now+leaseMs};this.documentExpiryReminders.set(key,next);
      out.push({id:key,fileId:r.fileId,validUntil:r.validUntil,leadDays:r.leadDays,attempts:next.attempts,fileName:f.name,email:u.email});
    }
    return out;
  }
  async completeDocumentExpiryReminder(id:string,success:boolean,error:string|null,now:number):Promise<void>{
    const r=this.documentExpiryReminders.get(id);if(!r)return;const retry=!success&&r.attempts<5;
    this.documentExpiryReminders.set(id,{...r,status:success?'sent':retry?'queued':'failed',lockedUntil:null,availableAt:retry?now+Math.min(3_600_000,60_000*2**Math.max(0,r.attempts-1)):r.availableAt});
  }
  async claimDocumentExtractionJobs(limit:number,now:number,leaseMs:number):Promise<DocumentExtractionJobRecord[]>{
    for(const v of this.versions.values()){
      const f=this.files.get(v.fileId);if(v.scanState!=='clean'||f?.status!=='active'||f.currentVersionId!==v.id)continue;
      if(![...this.documentExtractionJobs.values()].some(j=>j.versionId===v.id)){
        const id=String(++this.queueSequence);this.documentExtractionJobs.set(id,{fileId:f.id,versionId:v.id,attempts:0,availableAt:now,lockedUntil:null,status:'queued'});
      }
    }
    const out:DocumentExtractionJobRecord[]=[];
    for(const [id,j] of this.documentExtractionJobs){
      if(out.length>=limit)break;
      if(!['queued','processing'].includes(j.status))continue;
      const v=this.versions.get(j.versionId);if(!v||this.files.get(j.fileId)?.currentVersionId!==j.versionId){this.documentExtractionJobs.set(id,{...j,status:'completed',lockedUntil:null});continue;}
      if(j.availableAt>now||(j.lockedUntil!==null&&j.lockedUntil>now))continue;
      this.documentExtractionJobs.set(id,{...j,status:'processing',attempts:j.attempts+1,lockedUntil:now+leaseMs});
      out.push({id,fileId:j.fileId,versionId:j.versionId,blobKey:v.blobKey,detectedMime:v.detectedMime??null,attempts:j.attempts+1});
    }
    return out;
  }
  async completeDocumentExtractionJob(id:string,text:string,status:'ready'|'unsupported'|'failed',error:string|null,now:number):Promise<void>{
    const j=this.documentExtractionJobs.get(id);if(!j)return;
    const retry=status==='failed'&&j.attempts<3;
    this.documentExtractionJobs.set(id,{...j,status:retry?'queued':status==='failed'?'failed':'completed',lockedUntil:null,availableAt:retry?now+Math.min(300000,30000*2**Math.max(0,j.attempts-1)):j.availableAt});
    const file=this.files.get(j.fileId);if(file?.currentVersionId===j.versionId)this.documentSearchText.set(j.fileId,{versionId:j.versionId,text:status==='ready'?text.slice(0,10_000_000):'',status:status==='ready'?'ready':status==='failed'?'failed':'pending'});
  }
  async listSavedSearches(ownerId:string,orgUnitId:string|null):Promise<SavedSearchRecord[]>{
    return [...this.savedSearches.values()].filter(x=>x.ownerId===ownerId||(x.isShared&&x.orgUnitId===orgUnitId)).sort((a,b)=>b.updatedAt-a.updatedAt);
  }
  async listDocumentExpiry(ownerIds:string[]|null,before:number,after:number,limit:number){
    const out:{fileId:string;name:string;ownerId:string;validUntil:number}[]=[];
    for(const [fileId,d] of this.fileDocumentDetails){const f=this.files.get(fileId);if(f?.status==='active'&&(ownerIds===null||ownerIds.includes(f.ownerId))&&d.validUntil!==null&&d.validUntil>=before&&d.validUntil<=after&&d.documentStatus!=='archived'&&d.documentStatus!=='expired')out.push({fileId,name:f.name,ownerId:f.ownerId,validUntil:d.validUntil});}
    return out.sort((a,b)=>a.validUntil-b.validUntil).slice(0,limit);
  }

}
