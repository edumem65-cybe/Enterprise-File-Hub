import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Deps, SessionRecord, UserRecord } from '../app/ports.ts';
import type { FsStorage } from '../storage/fs-storage.ts';
import type { RateLimiter } from './util.ts';

export interface AppConfig {
  cookieSecure: boolean;
  sessionTtlMs: number; // absolute lifetime of a login
  sessionIdleMs: number; // inactivity limit
  allowedOrigins: string[]; // extra origins allowed for state-changing requests (same origin is always allowed)
  trustProxy: boolean;
  webRoot: string;
  xAccelPrefix: string | null; // e.g. /internal-blobs: let nginx send the bytes after the application authorised the download
  trashRetentionDays: number;
  metricsToken: string | null;
  uploadsEnabled: boolean; // when false, new uploads are refused with 503 uploads_disabled
  officeRendererUrl?: string | null; // private Gotenberg service; null disables Office previews
  documentExtractorUrl?: string | null; // private Tika service; null disables content extraction/OCR
  documentAiApiUrl?: string | null;
  documentAiApiKey?: string | null;
  documentAiModel?: string | null;
  mailApiUrl?: string | null;
  mailApiKey?: string | null;
  mailFrom?: string | null;
  publicAppUrl?: string | null;
}

export interface App {
  deps: Deps;
  config: AppConfig;
  storage: FsStorage;
  loginLimiter: RateLimiter;
  locks: Set<string>; // upload sessions currently receiving a chunk (single process)
  log: (line: string) => void;
}

export interface Ctx {
  app: App;
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  params: Record<string, string>;
  user: UserRecord | null;
  session: SessionRecord | null;
}
