import { randomUUID } from 'node:crypto';
import { MemoryRepo } from './app/memory-repo.ts';
import type { Deps, Repo } from './app/ports.ts';
import { hashPassword } from './auth/password.ts';
import { temporaryPassword } from './app/admin.ts';
import { loadSettings } from './config.ts';
import { migrate } from './db/migrate.ts';
import { ChainedPostgresRepo } from './db/chained-postgres-repo.ts';
import type { SqlPool } from './db/postgres-repo.ts';
import type { App } from './http/context.ts';
import { buildRouter, createHttpServer } from './http/server.ts';
import { RateLimiter } from './http/util.ts';
import { startJobs } from './jobs/maintenance.ts';
import { createLibraryService } from './library/service.ts';
import { createPostgresLibraryRepo, type Db } from './library/postgres-library-repo.ts';
import { setLibraryService } from './library/wiring.ts';
import { ClamdScanner } from './scan/clamd.ts';
import type { Scanner } from './scan/clamd.ts';
import { DevScanner } from './scan/dev-scanner.ts';
import { FsStorage } from './storage/fs-storage.ts';
import { assertSameFilesystem, ensureStageDirs } from './storage/paths.ts';

const DEFAULT_BLOCKED = ['exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'pif', 'vbs', 'vbe', 'wsf', 'ps1', 'dll', 'sys', 'lnk', 'hta'];
const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);

async function main(): Promise<void> {
  const settings = loadSettings();
  let repo: Repo;
  let pool: (SqlPool & { end(): Promise<void> }) | null = null;
  const blocked = new Set(DEFAULT_BLOCKED);

  if (settings.store === 'postgres') {
    const pgName = 'pg';
    const pg = (await import(pgName)) as { Pool: new (cfg: object) => SqlPool & { end(): Promise<void> } };
    pool = new pg.Pool({ connectionString: settings.databaseUrl, max: 20 });
    await migrate(pool, settings.migrationsDir, log);
    repo = new ChainedPostgresRepo(pool); // audit rows are linked into a tamper-evident hash chain
    const refresh = async () => {
      const rows = (await pool?.query('SELECT extension FROM blocked_extensions'))?.rows ?? [];
      blocked.clear();
      for (const r of rows) blocked.add(String(r.extension));
    };
    await refresh();
    setInterval(() => void refresh().catch((e: Error) => log(`blocked extensions refresh failed: ${e.message}`)), 300_000).unref();
    // Public library: connected only to the real database (the in-memory mode answers 503 for it).
    setLibraryService(createLibraryService(createPostgresLibraryRepo(pool as unknown as Db), () => Date.now()));
  } else {
    const mem = new MemoryRepo();
    const org = randomUUID();
    await mem.insertOrgUnit({ id: org, name: 'IT' });
    const password = temporaryPassword();
    await mem.insertUser({
      id: randomUUID(), role: 'super_admin', managedBy: null, status: 'active', email: 'admin@example.com', firstName: 'Admin', lastName: 'Demo', orgUnit: 'IT',
      quotaBytes: null, maxFiles: null, passwordHash: await hashPassword(password), mustChangePassword: true, failedLoginCount: 0, lockedUntil: null, accountExpiresAt: null,
    });
    repo = mem;
    log(`MEMORY MODE (data is lost on exit). Sign in as admin@example.com with the temporary password: ${password}`);
  }

  ensureStageDirs(settings.storageRoot);
  assertSameFilesystem(settings.storageRoot);
  const storage = new FsStorage(settings.storageRoot);
  const deps: Deps = {
    repo,
    storage,
    quotaProfiles: new Map(),
    now: () => Date.now(),
    newId: () => randomUUID(),
    config: {
      maxFileBytes: settings.maxFileBytes,
      maxChunkBytes: 16n * 1024n * 1024n,
      maxConcurrentUploads: 3,
      uploadTtlMs: 24 * 3_600_000,
      blockedExtensions: blocked,
      downloadSecret: settings.downloadSecret,
    },
  };
  const app: App = {
    deps,
    storage,
    log,
    locks: new Set(),
    loginLimiter: new RateLimiter(10, 60_000),
    config: {
      cookieSecure: settings.cookieSecure,
      sessionTtlMs: 8 * 3_600_000,
      sessionIdleMs: 30 * 60_000,
      allowedOrigins: settings.allowedOrigins,
      trustProxy: settings.trustProxy,
      webRoot: settings.webRoot,
      xAccelPrefix: settings.xAccelPrefix,
      trashRetentionDays: settings.trashRetentionDays,
      metricsToken: settings.metricsToken,
      uploadsEnabled: settings.uploadsEnabled,
      officeRendererUrl: settings.officeRendererUrl,
      documentExtractorUrl: settings.documentExtractorUrl,
      documentAiApiUrl: settings.documentAiApiUrl,
      documentAiApiKey: settings.documentAiApiKey,
      documentAiModel: settings.documentAiModel,
      mailApiUrl: settings.mailApiUrl,
      mailApiKey: settings.mailApiKey,
      mailFrom: settings.mailFrom,
      publicAppUrl: settings.publicAppUrl,
    },
  };

  const scanner: Scanner =
    settings.scanner === 'dev'
      ? new DevScanner()
      : new ClamdScanner({
          host: settings.clamdHost,
          port: settings.clamdPort,
          mapPath: (p) => (settings.clamdPathMap && p.startsWith(settings.clamdPathMap.local) ? settings.clamdPathMap.remote + p.slice(settings.clamdPathMap.local.length) : p),
        });
  if (settings.scanner === 'dev') log('WARNING: development scanner in use (recognises only the EICAR test file)');
  if (!settings.uploadsEnabled) log('NOTICE: uploads are disabled (UPLOADS_ENABLED=false); downloads and administration remain available');

  const server = createHttpServer(app, buildRouter(settings.role));
  server.requestTimeout = 0; // chunks of large uploads may take long on slow links; each chunk is bounded in size
  const stopJobs = settings.role === 'api' ? async () => undefined : startJobs(app, scanner);
  await new Promise<void>((resolve) => server.listen(settings.port, settings.host, resolve));
  log(`listening on ${settings.host}:${settings.port} (role ${settings.role}, store ${settings.store})`);

  const shutdown = async (signal: string) => {
    log(`${signal}: shutting down`);
    server.close();
    await stopJobs();
    await pool?.end();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err: Error) => {
  console.error(`start-up failed: ${err.message}`);
  process.exit(1);
});
