import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Settings {
  role: 'all' | 'api' | 'file';
  store: 'postgres' | 'memory';
  host: string;
  port: number;
  databaseUrl: string | null;
  storageRoot: string;
  downloadSecret: string;
  cookieSecure: boolean;
  allowedOrigins: string[];
  trustProxy: boolean;
  webRoot: string;
  migrationsDir: string;
  xAccelPrefix: string | null;
  maxFileBytes: bigint;
  trashRetentionDays: number;
  metricsToken: string | null;
  scanner: 'clamd' | 'dev';
  clamdHost: string;
  clamdPort: number;
  clamdPathMap: { local: string; remote: string } | null;
  uploadsEnabled: boolean;
  officeRendererUrl: string | null;
  documentExtractorUrl: string | null;
  documentAiApiUrl: string | null;
  documentAiApiKey: string | null;
  documentAiModel: string | null;
  mailApiUrl: string | null;
  mailApiKey: string | null;
  mailFrom: string | null;
  publicAppUrl: string | null;
}

const here = path.dirname(fileURLToPath(import.meta.url));

function bool(v: string | undefined, fallback: boolean): boolean {
  return v === undefined ? fallback : v === 'true' || v === '1';
}

// Reads the environment once at start-up and refuses to run with an unsafe or incomplete setup.
export function loadSettings(env: NodeJS.ProcessEnv = process.env): Settings {
  const store = (env.STORE ?? 'postgres') as Settings['store'];
  if (store !== 'postgres' && store !== 'memory') throw new Error('STORE must be postgres or memory');
  const role = (env.ROLE ?? 'all') as Settings['role'];
  if (!['all', 'api', 'file'].includes(role)) throw new Error('ROLE must be all, api or file');
  const databaseUrl = env.DATABASE_URL ?? null;
  if (store === 'postgres' && databaseUrl === null) throw new Error('DATABASE_URL is required (or set STORE=memory for a local demo)');

  let downloadSecret = env.DOWNLOAD_SECRET ?? '';
  if (downloadSecret === '') {
    if (store === 'postgres') throw new Error('DOWNLOAD_SECRET is required (at least 32 characters, the same on every instance)');
    downloadSecret = randomBytes(32).toString('hex'); // memory demo: a throw-away secret
  }
  if (Buffer.byteLength(downloadSecret) < 32) throw new Error('DOWNLOAD_SECRET must be at least 32 bytes');

  const map = env.CLAMD_PATH_MAP;
  let clamdPathMap: Settings['clamdPathMap'] = null;
  if (map !== undefined && map.includes('=')) {
    const [local, remote] = map.split('=') as [string, string];
    clamdPathMap = { local, remote };
  }
  const scanner = (env.SCANNER ?? (store === 'memory' ? 'dev' : 'clamd')) as Settings['scanner'];
  if (scanner === 'dev' && store === 'postgres' && env.ALLOW_DEV_SCANNER !== 'true') {
    throw new Error('SCANNER=dev only recognises the EICAR test file; set ALLOW_DEV_SCANNER=true if you really want it with a real database');
  }

  let officeRendererUrl = env.OFFICE_RENDERER_URL?.trim() || null;
  if (officeRendererUrl !== null) {
    let parsed: URL;
    try { parsed = new URL(officeRendererUrl); } catch { throw new Error('OFFICE_RENDERER_URL must be a valid HTTP(S) origin'); }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) throw new Error('OFFICE_RENDERER_URL must be an HTTP(S) origin without credentials, path, query or fragment');
    officeRendererUrl = parsed.origin;
  }
  let documentExtractorUrl = env.DOCUMENT_EXTRACTOR_URL?.trim() || null;
  if (documentExtractorUrl !== null) {
    let parsed: URL;
    try { parsed = new URL(documentExtractorUrl); } catch { throw new Error('DOCUMENT_EXTRACTOR_URL must be a valid HTTP(S) origin'); }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error('DOCUMENT_EXTRACTOR_URL must be an HTTP(S) URL without credentials, query or fragment');
    documentExtractorUrl = parsed.origin + parsed.pathname.replace(/\/$/, '');
  }
  const documentAiApiUrl = env.DOCUMENT_AI_API_URL?.trim() || null;
  const documentAiApiKey = env.DOCUMENT_AI_API_KEY?.trim() || null;
  const documentAiModel = env.DOCUMENT_AI_MODEL?.trim() || null;
  const aiParts = [documentAiApiUrl, documentAiApiKey, documentAiModel];
  if (aiParts.some(Boolean) && aiParts.some((x) => !x)) throw new Error('DOCUMENT_AI_API_URL, DOCUMENT_AI_API_KEY and DOCUMENT_AI_MODEL must be configured together');
  if (documentAiApiUrl !== null) {
    const aiUrl = new URL(documentAiApiUrl);
    if (!['https:', 'http:'].includes(aiUrl.protocol) || aiUrl.username || aiUrl.password || aiUrl.search || aiUrl.hash) throw new Error('DOCUMENT_AI_API_URL must be an HTTP(S) endpoint without credentials, query or fragment');
  }
  const mailApiUrl = env.MAIL_API_URL?.trim() || null;
  const mailApiKey = env.MAIL_API_KEY?.trim() || null;
  const mailFrom = env.MAIL_FROM?.trim() || null;
  const publicAppUrl = env.PUBLIC_APP_URL?.trim() || null;
  const mailParts = [mailApiUrl, mailApiKey, mailFrom, publicAppUrl];
  if (mailParts.some(Boolean) && mailParts.some((x) => !x)) throw new Error('MAIL_API_URL, MAIL_API_KEY, MAIL_FROM and PUBLIC_APP_URL must be configured together');
  if (mailApiUrl !== null) {
    const mailUrl = new URL(mailApiUrl);
    if (mailUrl.protocol !== 'https:' || mailUrl.username || mailUrl.password) throw new Error('MAIL_API_URL must be an HTTPS URL without credentials');
    const publicUrl = new URL(publicAppUrl as string);
    if (!['https:', 'http:'].includes(publicUrl.protocol) || publicUrl.username || publicUrl.password || publicUrl.search || publicUrl.hash) throw new Error('PUBLIC_APP_URL must be an HTTP(S) origin or base URL');
  }
  return {
    role,
    store,
    host: env.HOST ?? '0.0.0.0',
    port: Number(env.PORT ?? 8080),
    databaseUrl,
    storageRoot: path.resolve(env.STORAGE_ROOT ?? './.data/storage'),
    downloadSecret,
    cookieSecure: bool(env.COOKIE_SECURE, env.NODE_ENV === 'production'),
    allowedOrigins: (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    trustProxy: bool(env.TRUST_PROXY, false),
    webRoot: path.resolve(env.WEB_ROOT ?? path.join(here, '../../web/public')),
    migrationsDir: path.resolve(env.MIGRATIONS_DIR ?? path.join(here, '../db/migrations')),
    xAccelPrefix: env.X_ACCEL_PREFIX ?? null,
    // ClamAV's MaxFileSize tops out around 4 GB: anything bigger would be rejected as unscannable, so the default stays below it
    maxFileBytes: BigInt(env.MAX_FILE_BYTES ?? 4000 * 1024 ** 2),
    trashRetentionDays: Number(env.TRASH_RETENTION_DAYS ?? 30),
    metricsToken: env.METRICS_TOKEN ?? null,
    scanner,
    clamdHost: env.CLAMD_HOST ?? '127.0.0.1',
    clamdPort: Number(env.CLAMD_PORT ?? 3310),
    clamdPathMap,
    // Kill switch for new uploads while the scanner has no signatures. Downloads, browsing and admin work stay on.
    uploadsEnabled: bool(env.UPLOADS_ENABLED, true),
    officeRendererUrl,
    documentExtractorUrl,
    documentAiApiUrl,
    documentAiApiKey,
    documentAiModel,
    mailApiUrl,
    mailApiKey,
    mailFrom,
    publicAppUrl,
  };
}
