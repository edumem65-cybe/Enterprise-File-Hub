import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryRepo } from './memory-repo.ts';
import type { DocumentReviewRecord, DocumentReviewStepRecord, UserRecord, FileRecord, VersionRecord } from './ports.ts';

const makeUser = (id:string, orgUnitId:string):UserRecord => ({
  id, role:'user', managedBy:null, status:'active', email:id+'@example.test', firstName:id, lastName:'Tester', orgUnit:'Unit', orgUnitId,
  quotaBytes:null, maxFiles:null, passwordHash:null, mustChangePassword:false, failedLoginCount:0, lockedUntil:null, accountExpiresAt:null,
});
const makeFile = (id:string,ownerId:string,versionId:string):FileRecord => ({id,folderId:'folder-'+ownerId,ownerId,name:id+'.pdf',status:'active',currentVersionId:versionId});
const makeVersion = (id:string,fileId:string,createdBy:string):VersionRecord => ({
  id,fileId,versionNo:1,blobKey:'a'.repeat(32),sizeBytes:12n,sha256:'b'.repeat(64),scanState:'clean',rejectReason:null,createdBy,detectedMime:'application/pdf',createdAt:1_700_000_000_000,immutableUntil:null,
});

test('document catalog, typed metadata, tags and atomic numbering are persisted in MemoryRepo', async () => {
  const repo=new MemoryRepo();await repo.insertUser(makeUser('owner','org-a'));
  await repo.insertFile(makeFile('file-a','owner','version-a'));await repo.insertVersion(makeVersion('version-a','file-a','owner'));
  await repo.saveDocumentType({id:'type-a',orgUnitId:'org-a',code:'contract',name:'قرارداد',description:null,numberingPrefix:'CTR-',numberingNext:1,numberingWidth:4,requiresReview:true,defaultValidityDays:365,isActive:true,createdBy:'owner'});
  await repo.saveDocumentMetadataDefinition({id:'def-a',documentTypeId:'type-a',fieldKey:'contract_no',label:'شماره قرارداد',valueType:'text',isRequired:true,isSearchable:true,options:[],sortOrder:0});
  await repo.saveDocumentTag({id:'tag-a',orgUnitId:'org-a',name:'مهم',normalizedName:'مهم',color:'amber',createdBy:'owner'});
  await repo.setFileDocumentDetails('file-a','type-a',null,'draft',null,{contract_no:'A-100'});
  await repo.attachFileDocumentTags('file-a',['tag-a'],'owner');
  await repo.saveDocumentTag({id:'tag-a',orgUnitId:'org-a',name:'مهم و فوری',normalizedName:'مهم و فوری',color:'red',createdBy:'owner'});
  assert.equal((await repo.listFileDocumentTags('file-a'))[0]?.name,'مهم و فوری');
  assert.equal(await repo.assignDocumentNumber('file-a','type-a'),'CTR-0001');
  await repo.insertFile(makeFile('file-b','owner','version-b'));
  assert.equal(await repo.assignDocumentNumber('file-b','type-a'),'CTR-0002');
  assert.equal((await repo.listFileDocumentDetails('file-a'))?.documentNumber,'CTR-0001');
  assert.equal((await repo.listFileDocumentDetails('file-b'))?.documentNumber,'CTR-0002');
  assert.deepEqual((await repo.listFileDocumentTags('file-a')).map(x=>x.id),['tag-a']);
  assert.equal((await repo.listDocumentMetadataDefinitions('type-a'))[0]?.fieldKey,'contract_no');
});

test('typed metadata search only matches searchable definitions and exact fields', async () => {
  const repo=new MemoryRepo();await repo.insertUser(makeUser('owner','org-a'));
  await repo.insertFile(makeFile('file-a','owner','version-a'));await repo.insertVersion(makeVersion('version-a','file-a','owner'));
  await repo.saveDocumentType({id:'type-a',orgUnitId:'org-a',code:'contract',name:'Contract',description:null,numberingPrefix:'C-',numberingNext:1,numberingWidth:4,requiresReview:false,defaultValidityDays:null,isActive:true,createdBy:'owner'});
  await repo.saveDocumentMetadataDefinition({id:'def-a',documentTypeId:'type-a',fieldKey:'contract_no',label:'Contract number',valueType:'text',isRequired:false,isSearchable:true,options:[],sortOrder:0});
  await repo.saveDocumentMetadataDefinition({id:'def-b',documentTypeId:'type-a',fieldKey:'private_note',label:'Private note',valueType:'text',isRequired:false,isSearchable:false,options:[],sortOrder:1});
  await repo.setFileDocumentDetails('file-a','type-a',null,'draft',null,{contract_no:'CN-100',private_note:'secret'});
  const found=await repo.searchDocuments(['owner'],'',{typeId:'type-a',metadataKey:'contract_no',metadataValue:'CN-100'},10);
  assert.equal(found.length,1);assert.equal(found[0]?.file.id,'file-a');
  const hidden=await repo.searchDocuments(['owner'],'',{metadataKey:'private_note',metadataValue:'secret'},10);
  assert.equal(hidden.length,0);
});

test('multi-step reviews enforce reviewer order and pin the reviewed version', async () => {
  const repo=new MemoryRepo();for(const id of ['owner','reviewer-1','reviewer-2'])await repo.insertUser(makeUser(id,'org-a'));
  await repo.insertFile(makeFile('file-a','owner','version-a'));await repo.insertVersion(makeVersion('version-a','file-a','owner'));
  await repo.setFileDocumentDetails('file-a',null,null,'in_review',null,{});
  const review:DocumentReviewRecord={id:'review-a',fileId:'file-a',versionId:'version-a',requestedBy:'owner',status:'pending',currentStep:1,submittedAt:100,completedAt:null,dueAt:1000};
  const steps:DocumentReviewStepRecord[]=[
    {id:'step-1',reviewId:'review-a',stepNo:1,reviewerId:'reviewer-1',decision:'pending',comment:null,decidedAt:null},
    {id:'step-2',reviewId:'review-a',stepNo:2,reviewerId:'reviewer-2',decision:'pending',comment:null,decidedAt:null},
  ];
  await repo.insertDocumentReview(review,steps);
  assert.equal(await repo.decideDocumentReviewStep('review-a','reviewer-2','approved',null,200),false);
  assert.equal((await repo.listAssignedDocumentReviews('reviewer-1')).length,1);
  assert.equal(await repo.decideDocumentReviewStep('review-a','reviewer-1','approved','ok',300),true);
  assert.equal((await repo.getDocumentReview('review-a'))?.currentStep,2);
  assert.equal((await repo.listAssignedDocumentReviews('reviewer-2')).length,1);
  assert.equal(await repo.decideDocumentReviewStep('review-a','reviewer-2','approved',null,400),true);
  assert.equal((await repo.getDocumentReview('review-a'))?.status,'approved');
  assert.equal((await repo.listFileDocumentDetails('file-a'))?.documentStatus,'approved');
  await repo.updateFile({...makeFile('file-a','owner','version-b')});
  assert.equal((await repo.getDocumentReview('review-a'))?.status,'approved');
});

test('a newer version cancels pending review and makes reviewer inbox empty', async () => {
  const repo=new MemoryRepo();await repo.insertUser(makeUser('owner','org-a'));await repo.insertUser(makeUser('reviewer','org-a'));
  await repo.insertFile(makeFile('file-a','owner','version-a'));await repo.insertVersion(makeVersion('version-a','file-a','owner'));
  const review:DocumentReviewRecord={id:'review-a',fileId:'file-a',versionId:'version-a',requestedBy:'owner',status:'pending',currentStep:1,submittedAt:100,completedAt:null,dueAt:null};
  const step:DocumentReviewStepRecord={id:'step-a',reviewId:'review-a',stepNo:1,reviewerId:'reviewer',decision:'pending',comment:null,decidedAt:null};
  await repo.insertDocumentReview(review,[step]);
  await repo.updateFile(makeFile('file-a','owner','version-b'));
  assert.equal((await repo.getDocumentReview('review-a'))?.status,'cancelled');
  assert.equal((await repo.listAssignedDocumentReviews('reviewer')).length,0);
});

test('saved searches are shared only within their organization', async () => {
  const repo=new MemoryRepo();const now=1000;
  await repo.saveSearch({id:'s-a',ownerId:'user-a',orgUnitId:'org-a',name:'Contracts',querySpec:{q:'contract'},isShared:true,createdAt:now,updatedAt:now});
  assert.equal((await repo.listSavedSearches('user-b','org-a')).length,1);
  assert.equal((await repo.listSavedSearches('user-c','org-b')).length,0);
});

test('expiry reminders are deduplicated and claimed with retry metadata', async () => {
  const repo=new MemoryRepo();await repo.insertUser(makeUser('owner','org-a'));
  await repo.insertFile(makeFile('file-a','owner','version-a'));
  const now=1_700_000_000_000;const validUntil=now+6*86_400_000+1_000;
  await repo.setFileDocumentDetails('file-a',null,null,'approved',validUntil,{});
  await repo.enqueueDocumentExpiryReminders(now);await repo.enqueueDocumentExpiryReminders(now);
  const claimed=await repo.claimDocumentExpiryReminders(10,now,60_000);
  assert.equal(claimed.length,1);assert.equal(claimed[0]?.leadDays,7);
  await repo.completeDocumentExpiryReminder(claimed[0]!.id,true,null,now+1000);
  assert.equal((await repo.claimDocumentExpiryReminders(10,now+2000,60_000)).length,0);
  assert.equal(await repo.expireDocuments(validUntil+1),1);
  assert.equal((await repo.listFileDocumentDetails('file-a'))?.documentStatus,'expired');
});


test('management reports aggregate only the requested owner scope and include quota usage', async () => {
  const repo=new MemoryRepo();const owner=makeUser('owner','org-a');owner.quotaBytes=1000n;await repo.insertUser(owner);
  const now=1_700_000_000_000;await repo.insertFile(makeFile('file-a','owner','version-a'));await repo.insertVersion(makeVersion('version-a','file-a','owner'));
  repo.usage.set('owner',{usedBytes:100n,reservedBytes:0n,fileCount:1,reservedFiles:0});
  repo.auditLog.push({at:now,actorId:'owner',action:'upload.complete',resourceType:'file',resourceId:'file-a',outcome:'success'});
  const report=await repo.getDocumentReport(['owner'],{from:now-1000,to:now+1000},now);
  assert.equal(report.totals.activeDocuments,1);assert.equal(report.totals.activeUsers,1);
  assert.equal(report.totals.storageBytes,'100');assert.equal(report.totals.quotaBytes,'1000');
  assert.equal(report.totals.quotaUsagePercent,10);assert.equal(report.totals.uploads,1);
  const isolated=await repo.getDocumentReport(['someone-else'],{from:now-1000,to:now+1000},now);
  assert.equal(isolated.totals.activeDocuments,0);assert.equal(isolated.totals.storageBytes,'0');
});


test('AI classification remains advisory and is hidden after a newer version', async () => {
  const repo=new MemoryRepo();await repo.insertUser(makeUser('owner','org-a'));
  await repo.insertFile(makeFile('file-a','owner','version-a'));
  await repo.saveDocumentType({id:'type-a',orgUnitId:'org-a',code:'policy',name:'Policy',description:null,numberingPrefix:'P-',numberingNext:1,numberingWidth:4,requiresReview:false,defaultValidityDays:null,isActive:true,createdBy:'owner'});
  await repo.saveDocumentAISuggestion({fileId:'file-a',versionId:'version-a',suggestedTypeId:'type-a',confidence:0.92,explanation:'policy wording',model:'test-model',createdAt:100});
  assert.equal((await repo.getDocumentAISuggestion('file-a'))?.confidence,0.92);
  await repo.updateFile(makeFile('file-a','owner','version-b'));
  assert.equal(await repo.getDocumentAISuggestion('file-a'),undefined);
});


test('text extraction jobs index only the current version and search respects owner scope', async () => {
  const repo=new MemoryRepo();await repo.insertUser(makeUser('owner','org-a'));await repo.insertUser(makeUser('other','org-b'));
  await repo.insertFile(makeFile('file-a','owner','version-a'));await repo.insertVersion(makeVersion('version-a','file-a','owner'));
  await repo.insertFile(makeFile('file-b','other','version-b'));await repo.insertVersion(makeVersion('version-b','file-b','other'));
  const jobs=await repo.claimDocumentExtractionJobs(10,1_700_000_000_000,60_000);
  assert.equal(jobs.length,2);
  const ownerJob=jobs.find(x=>x.fileId==='file-a')!;
  await repo.completeDocumentExtractionJob(ownerJob.id,'Confidential contract renewal terms','ready',null,1_700_000_000_100);
  const results=await repo.searchDocuments(['owner'],'contract',{},20);
  assert.equal(results.length,1);assert.equal(results[0]?.file.id,'file-a');assert.match(results[0]?.snippet??'',/contract/);
  assert.equal((await repo.searchDocuments(['other'],'contract',{},20)).length,0);
  await repo.updateFile(makeFile('file-a','owner','version-new'));
  assert.equal((await repo.searchDocuments(['owner'],'contract',{},20)).length,0);
});
