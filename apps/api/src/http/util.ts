import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Result } from '../app/use-cases.ts';

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

// bigint values (sizes, quotas) travel as strings: JSON numbers lose precision above 2^53.
function replacer(_key: string, value: unknown): unknown {
  return typeof value === 'bigint' ? value.toString() : value;
}

export function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string | string[]> = {}): void {
  const text = JSON.stringify(body, replacer);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(text);
}

export function sendNoContent(res: ServerResponse, headers: Record<string, string | string[]> = {}): void {
  res.writeHead(204, headers);
  res.end();
}

export function sendError(res: ServerResponse, status: number, code: string, extra: Record<string, unknown> = {}): void {
  const body = JSON.stringify({ type: 'about:blank', title: code, status, code, ...extra }, replacer);
  res.writeHead(status, { 'Content-Type': 'application/problem+json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

const STATUS: Record<string, number> = {
  unauthorized: 401, forbidden: 403, not_found: 404, expired: 410,
  not_available: 409, name_taken: 409, email_taken: 409, invalid_state: 409, offset_mismatch: 409, already_finalized: 409, incomplete: 409,
  not_empty: 409, already_current: 409, cross_owner_move: 409, parent_not_found: 404,
  validation: 422, invalid_name: 422, invalid_target: 422, invalid_permissions: 422, invalid_expiry: 422, weak_password: 422, same_password: 422,
  query_too_short: 422, empty_file: 422, empty: 422, unterminated_quote: 422, duplicate_header: 422, too_many_rows: 413,
  file_too_large: 413, chunk_too_large: 413, exceeds_declared_size: 413, quota_bytes_exceeded: 413, quota_files_exceeded: 413,
  blocked_extension: 415, detected_executable: 415, invalid_content_type: 415,
  too_many_concurrent_uploads: 429, checksum_mismatch: 460, write_failed: 500,
  wrong_current_password: 403, legal_hold: 409, immutable_retention: 409, retention_protected: 409, default_policy_required: 409, admin_required: 403, purge_reason_required: 422,
};

export function statusFor(code: string): number {
  return STATUS[code] ?? 400;
}

// Maps a use-case Result to an HTTP response.
export function sendResult<T>(res: ServerResponse, result: Result<T>, okStatus = 200, shape?: (v: T) => unknown): void {
  if (result.ok) {
    if (okStatus === 204) sendNoContent(res);
    else sendJson(res, okStatus, shape ? shape(result.value) : result.value);
  } else {
    sendError(res, statusFor(result.code), result.code, result.errors ? { errors: result.errors } : {});
  }
}

export async function readBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > maxBytes) throw new HttpError(413, 'body_too_large');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

export async function readJson(req: IncomingMessage, maxBytes = 1_000_000): Promise<Record<string, unknown>> {
  const raw = (await readBody(req, maxBytes)).toString('utf8');
  if (raw.trim() === '') return {};
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('not an object');
    return v as Record<string, unknown>;
  } catch {
    throw new HttpError(400, 'invalid_json');
  }
}

export function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) {
      const key = part.slice(0, i).trim();
      try { out[key] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* malformed cookies are ignored */ }
    }
  }
  return out;
}

export function serializeCookie(name: string, value: string, opts: { maxAgeSec?: number; secure: boolean }): string {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (opts.secure) parts.push('Secure');
  if (opts.maxAgeSec !== undefined) parts.push(`Max-Age=${opts.maxAgeSec}`);
  return parts.join('; ');
}

// Fixed-window limiter in memory: enough for a single process; a shared store is needed once the API is scaled out.
export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  private readonly limit: number;
  private readonly windowMs: number;
  constructor(limit: number, windowMs: number) {
    this.limit = limit;
    this.windowMs = windowMs;
  }
  allow(key: string, now: number): boolean {
    const h = this.hits.get(key);
    if (h === undefined || now >= h.resetAt) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
      if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (now >= v.resetAt) this.hits.delete(k);
      return true;
    }
    h.count++;
    return h.count <= this.limit;
  }
}

export function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  const fwd = req.headers['x-forwarded-for'];
  if (trustProxy && typeof fwd === 'string') return (fwd.split(',')[0] ?? '').trim();
  return req.socket.remoteAddress ?? 'unknown';
}
