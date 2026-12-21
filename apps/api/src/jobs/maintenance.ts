import { purgeFile } from '../app/files.ts';
import { readFile, stat } from 'node:fs/promises';
import { expireUpload } from '../app/use-cases.ts';
import type { App } from '../http/context.ts';
import { finalizeCompleted } from '../http/tus.ts';
import { processScanJob } from '../scan/scan-worker.ts';
import { STAGES } from '../storage/paths.ts';
import type { Scanner } from '../scan/clamd.ts';

const SCAN_LEASE_MS = 10 * 60_000; // a claimed job reappears after this if the worker dies

async function suggestDocumentType(app:App,fileId:string,versionId:string,extractedText:string):Promise<void>{
  const {documentAiApiUrl,documentAiApiKey,documentAiModel}=app.config;
  if(!documentAiApiUrl||!documentAiApiKey||!documentAiModel)return;
  const file=await app.deps.repo.getFile(fileId);const owner=file?await app.deps.repo.getUser(file.ownerId):undefined;
  if(!file||!owner||file.currentVersionId!==versionId)return;
  const types=await app.deps.repo.listDocumentTypes(owner.orgUnitId??null);if(!types.length)return;
  const catalog=types.map(t=>({id:t.id,code:t.code,name:t.name}));
  const response=await fetch(documentAiApiUrl,{
    method:'POST',headers:{Authorization:`Bearer ${documentAiApiKey}`,'Content-Type':'application/json'},
    signal:AbortSignal.timeout(20_000),
    body:JSON.stringify({model:documentAiModel,temperature:0,response_format:{type:'json_object'},messages:[
      {role:'system',content:'Classify this enterprise document using only one of the supplied document types. Return JSON only: {"typeId":"<id or null>","confidence":0.0,"explanation":"short reason"}. Never invent an id.'},
      {role:'user',content:JSON.stringify({documentName:file.name,availableTypes:catalog,extractedText:extractedText.slice(0,12_000)})},
    ]}),
  });
  if(!response.ok)throw new Error(`document AI provider returned HTTP ${response.status}`);
  const payload=await response.json() as {choices?:{message?:{content?:string}}[]};
  let raw=payload.choices?.[0]?.message?.content??'';
  raw=raw.replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'').trim();
  const result=JSON.parse(raw) as {typeId?:unknown;confidence?:unknown;explanation?:unknown};
  if(typeof result.typeId!=='string'||!types.some(t=>t.id===result.typeId))return;
  const confidence=Number(result.confidence);if(!Number.isFinite(confidence)||confidence<0.5||confidence>1)return;
  await app.deps.repo.saveDocumentAISuggestion({fileId,versionId,suggestedTypeId:result.typeId,confidence,
    explanation:typeof result.explanation==='string'?result.explanation.slice(0,1000):'',model:documentAiModel,createdAt:app.deps.now()});
}

// Background loops of the file-store role. Each loop skips a tick while its previous run is still going.
export function startJobs(app: App, scanner: Scanner): () => Promise<void> {
  const { deps, storage } = app;
  const running = new Set<string>();
  const timers: NodeJS.Timeout[] = [];

  const every = (name: string, ms: number, fn: () => Promise<void>) => {
    const tick = () => {
      if (running.has(name)) return;
      running.add(name);
      fn()
        .catch((err: Error) => app.log(`job ${name} failed: ${err.stack ?? err.message}`))
        .finally(() => running.delete(name));
    };
    timers.push(setInterval(tick, ms));
    setImmediate(tick);
  };

  // The queue is the database outbox: claim, process, mark done. Scanning also covers integrity (see scan-worker).
  every('scan', 2_000, async () => {
    const claimed = await deps.repo.claimScanJobs(4, deps.now(), SCAN_LEASE_MS);
    await Promise.all(
      claimed.map(async ({ id, job }) => {
        const r = await processScanJob({ deps, scanner, quarantinePath: (k) => storage.pathFor('quarantine', k) }, job);
        if (!r.ok) app.log(`scan job ${id} (${job.versionId}): ${r.code}`);
        await deps.repo.completeScanJob(id);
      }),
    );
  });

  // Apache Tika handles PDF/Office/text extraction. A full Tika image with Tesseract enables scanned-PDF OCR.
  every('document-extraction', 5_000, async () => {
    const endpoint = app.config.documentExtractorUrl;
    if (!endpoint) return; // keep jobs queued until an operator configures the private extractor
    const claimed = await deps.repo.claimDocumentExtractionJobs(2, deps.now(), 5 * 60_000);
    await Promise.all(claimed.map(async (job) => {
      try {
        const filePath = storage.pathFor('blobs', job.blobKey);
        const info = await stat(filePath);
        if (info.size <= 0 || info.size > 50 * 1024 * 1024) {
          await deps.repo.completeDocumentExtractionJob(job.id, '', 'unsupported', 'document exceeds extraction size limit', deps.now());
          return;
        }
        const bytes = await readFile(filePath);
        const response = await fetch(new URL('/tika', endpoint), {
          method: 'PUT',
          headers: { 'Content-Type': job.detectedMime ?? 'application/octet-stream', Accept: 'text/plain' },
          body: new Blob([new Uint8Array(bytes)]),
          signal: AbortSignal.timeout(120_000),
          redirect: 'error',
        });
        if (response.status === 415 || response.status === 422) {
          await deps.repo.completeDocumentExtractionJob(job.id, '', 'unsupported', `extractor rejected format (${response.status})`, deps.now());
          return;
        }
        if (!response.ok) throw new Error(`extractor returned HTTP ${response.status}`);
        const extracted = await response.text();
        if (Buffer.byteLength(extracted, 'utf8') > 10 * 1024 * 1024) throw new Error('extracted text exceeds 10 MiB');
        await deps.repo.completeDocumentExtractionJob(job.id, extracted, extracted.trim() ? 'ready' : 'unsupported', extracted.trim() ? null : 'no text extracted', deps.now());
        if(extracted.trim()&&app.config.documentAiApiUrl){try{await suggestDocumentType(app,job.fileId,job.versionId,extracted);}catch(error){app.log(`document AI suggestion ${job.versionId} failed: ${error instanceof Error?error.message:'unknown error'}`);}}
      } catch (error) {
        await deps.repo.completeDocumentExtractionJob(job.id, '', 'failed', error instanceof Error ? error.message.slice(0, 1000) : 'extraction failed', deps.now());
        app.log(`document extraction ${job.versionId} failed: ${error instanceof Error ? error.message : 'unknown error'}`);
      }
    }));
  });

  every('uploads', 60_000, async () => {
    for (const s of await deps.repo.listExpiredUploads(deps.now(), 100)) await expireUpload(deps, s);
    for (const s of await deps.repo.listCompleteUploads(20)) await finalizeCompleted(app, s.id); // uploads whose finalize was interrupted
  });

  every('document-expiry', 3_600_000, async () => {
    const now=deps.now();const expired=await deps.repo.expireDocuments(now);
    if(expired>0)await deps.repo.audit({at:now,actorId:null,action:'document.expiry.auto_expired',resourceType:'document',outcome:'success',metadata:{count:expired}});
  });

  every('document-expiry-reminders', 3_600_000, async () => {
    const { mailApiUrl, mailApiKey, mailFrom, publicAppUrl } = app.config;
    if (!mailApiUrl || !mailApiKey || !mailFrom || !publicAppUrl) return; // keep durable reminders queued until email is configured
    const now = deps.now();
    await deps.repo.enqueueDocumentExpiryReminders(now);
    const reminders = await deps.repo.claimDocumentExpiryReminders(25, now, 60_000);
    await Promise.all(reminders.map(async (item) => {
      const expiry = new Date(item.validUntil).toISOString().slice(0, 10);
      const link = new URL('/', publicAppUrl).toString();
      const subject = `Document expiry reminder: ${item.fileName}`;
      const text = `The document "${item.fileName}" expires on ${expiry} (in about ${item.leadDays} days). Open your organization document workspace: ${link}`;
      const safeName = item.fileName.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch);
      try {
        const response = await fetch(mailApiUrl, {
          method: 'POST',
          headers: { Authorization: `Bearer ${mailApiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': `document-expiry-${item.fileId}-${item.validUntil}-${item.leadDays}` },
          signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({ from: mailFrom, to: [item.email], subject, text,
            html: `<p>The document <strong>${safeName}</strong> expires on ${expiry} (in about ${item.leadDays} days).</p><p><a href="${link}">Open document workspace</a></p>` }),
        });
        if (!response.ok) throw new Error(`mail provider returned HTTP ${response.status}`);
        await deps.repo.completeDocumentExpiryReminder(item.id, true, null, deps.now());
      } catch (error) {
        const message = error instanceof Error ? error.message : 'email delivery failed';
        await deps.repo.completeDocumentExpiryReminder(item.id, false, message.slice(0, 1000), deps.now());
        app.log(`document expiry reminder ${item.id} failed: ${message}`);
      }
    }));
  });

  every('trash', 3_600_000, async () => {
    const now = deps.now();
    for (const id of await deps.repo.listPurgeableTrash(now, 50)) await purgeFile(deps, null, id, 'retention');
  });

  every('old-versions', 3_600_000, async () => {
    const now = deps.now();
    for (const id of await deps.repo.listPurgeableVersions(now, 100)) {
      const removed = await deps.repo.purgeVersion(id, false, now);
      if (removed === null) continue;
      for (const stage of STAGES) await storage.remove(stage, removed.blobKey);
      await deps.repo.audit({ at: now, actorId: null, action: 'version.purge', resourceType: 'version', resourceId: id,
        outcome: 'success', metadata: { reason: 'retention', sizeBytes: removed.sizeBytes.toString() } });
    }
  });

  return async () => {
    for (const t of timers) clearInterval(t);
    while (running.size > 0) await new Promise((resolve) => setTimeout(resolve, 100)); // let the running tick finish
  };
}
