import { purgeFile } from '../app/files.ts';
import { expireUpload } from '../app/use-cases.ts';
import type { App } from '../http/context.ts';
import { finalizeCompleted } from '../http/tus.ts';
import { processScanJob } from '../scan/scan-worker.ts';
import { STAGES } from '../storage/paths.ts';
import type { Scanner } from '../scan/clamd.ts';

const SCAN_LEASE_MS = 10 * 60_000; // a claimed job reappears after this if the worker dies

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

  every('uploads', 60_000, async () => {
    for (const s of await deps.repo.listExpiredUploads(deps.now(), 100)) await expireUpload(deps, s);
    for (const s of await deps.repo.listCompleteUploads(20)) await finalizeCompleted(app, s.id); // uploads whose finalize was interrupted
  });

  every('trash', 3_600_000, async () => {
    const before = deps.now() - app.config.trashRetentionDays * 86_400_000;
    for (const id of await deps.repo.listPurgeableTrash(before, 50)) await purgeFile(deps, null, id, 'retention');
  });

  every('old-versions', 3_600_000, async () => {
    const now = deps.now();
    for (const id of await deps.repo.listPurgeableVersions(now, 100)) {
      const removed = await deps.repo.purgeVersion(id, false);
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
