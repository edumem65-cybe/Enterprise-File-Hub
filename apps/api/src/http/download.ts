import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { stat } from 'node:fs/promises';
import { attachmentHeader, DOWNLOAD_SECURITY_HEADERS } from '../policy/content-disposition.ts';
import { verifyDownloadToken } from '../policy/tokens.ts';
import { authorizedDownloadBundle } from '../app/files.ts';
import { createZipStream } from './zip.ts';
import type { UserRecord } from '../app/ports.ts';
import type { Ctx } from './context.ts';
import type { Router } from './router.ts';
import { sendError } from './util.ts';

// Single byte range: "bytes=a-b", "bytes=a-" or "bytes=-n". Anything else is answered with the whole file.
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | 'invalid' | null {
  if (header === undefined || !header.startsWith('bytes=') || header.includes(',')) return null;
  const [a, b] = header.slice(6).split('-');
  let start: number;
  let end: number;
  if (a === '' && b !== undefined && b !== '') {
    const n = Number(b);
    if (!Number.isInteger(n) || n <= 0) return 'invalid';
    start = Math.max(size - n, 0);
    end = size - 1;
  } else {
    start = Number(a);
    end = b === undefined || b === '' ? size - 1 : Number(b);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0) return 'invalid';
  }
  if (start >= size || end < start) return 'invalid';
  return { start, end: Math.min(end, size - 1) };
}

export function registerDownload(r: Router): void {
  r.add('GET', '/files-zip', { auth: true }, async (ctx: Ctx) => {
    const raw = ctx.url.searchParams.get('ids') ?? '';
    const ids = raw.split(',').map((id) => id.trim()).filter(Boolean);
    const result = await authorizedDownloadBundle(ctx.app.deps, (ctx.user as UserRecord).id, ids);
    if (!result.ok) return sendError(ctx.res, result.code === 'unauthorized' ? 401 : result.code === 'invalid_selection' ? 422 : result.code === 'bundle_too_large' ? 413 : 404, result.code);
    const entries = result.value.map((entry) => ({ name: entry.fileName, path: ctx.app.storage.pathFor('blobs', entry.blobKey) }));
    ctx.res.writeHead(200, {
      ...DOWNLOAD_SECURITY_HEADERS,
      'Content-Type': 'application/zip',
      'Content-Disposition': attachmentHeader('files.zip'),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    const archive = Readable.from(createZipStream(entries));
    archive.on('error', (error) => ctx.res.destroy(error));
    archive.pipe(ctx.res);
  });

  // The token comes from POST /api/v1/versions/:id/download-url (access already decided and audited there).
  // It lives 60 seconds, is bound to one version and one user, and the cookie session must be the same user.
  r.add('GET', '/files-download/:token', { auth: true }, async (ctx: Ctx) => {
    const { app, res, req } = ctx;
    const user = ctx.user as UserRecord;
    const now = Math.floor(app.deps.now() / 1000);
    const verified = verifyDownloadToken(ctx.params.token as string, app.deps.config.downloadSecret, now, { userId: user.id });
    if (!verified.ok) return sendError(res, verified.reason === 'expired' ? 410 : 403, 'download_token_' + verified.reason);

    const { repo } = app.deps;
    const version = await repo.getVersion(verified.claims.versionId);
    const file = version === undefined ? undefined : await repo.getFile(version.fileId);
    // checked again at the moment of the transfer: only clean versions of active files leave the server
    if (version === undefined || file === undefined || version.scanState !== 'clean' || file.status !== 'active') return sendError(res, 404, 'not_found');

    const path = app.storage.pathFor('blobs', version.blobKey);
    let size: number;
    try {
      size = (await stat(path)).size;
    } catch {
      app.log(`download: blob missing for version ${version.id}`);
      return sendError(res, 500, 'storage_unavailable');
    }
    await repo.audit({ at: app.deps.now(), actorId: user.id, action: 'download.started', resourceType: 'version', resourceId: version.id, outcome: 'success' });

    const headers: Record<string, string> = {
      ...DOWNLOAD_SECURITY_HEADERS,
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': attachmentHeader(file.name),
      'Accept-Ranges': 'bytes',
      ETag: `"${version.sha256}"`,
    };
    if (app.config.xAccelPrefix !== null) {
      // nginx sends the bytes (ranges included); the application only authorised the transfer
      const k = version.blobKey;
      res.writeHead(200, { ...headers, 'X-Accel-Redirect': `${app.config.xAccelPrefix}/${k.slice(0, 2)}/${k.slice(2, 4)}/${k}` });
      return void res.end();
    }
    const range = parseRange(req.headers.range, size);
    if (range === 'invalid') {
      res.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}` });
      return void res.end();
    }
    if (range === null) {
      res.writeHead(200, { ...headers, 'Content-Length': String(size) });
      createReadStream(path).pipe(res);
    } else {
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${range.start}-${range.end}/${size}`, 'Content-Length': String(range.end - range.start + 1) });
      createReadStream(path, { start: range.start, end: range.end }).pipe(res);
    }
  });

  // Inline preview is deliberately restricted to passive document/image formats. Active formats (HTML/SVG)
  // are never served inline; every request re-checks the session, token, file state and clean scan verdict.
  r.add('GET', '/files-preview/:token', { auth: true }, async (ctx: Ctx) => {
    const { app, res, req } = ctx;
    const user = ctx.user as UserRecord;
    const now = Math.floor(app.deps.now() / 1000);
    const verified = verifyDownloadToken(ctx.params.token as string, app.deps.config.downloadSecret, now, { userId: user.id });
    if (!verified.ok) return sendError(res, verified.reason === 'expired' ? 410 : 403, 'preview_token_' + verified.reason);
    const version = await app.deps.repo.getVersion(verified.claims.versionId);
    const file = version === undefined ? undefined : await app.deps.repo.getFile(version.fileId);
    if (version === undefined || file === undefined || version.scanState !== 'clean' || file.status !== 'active') return sendError(res, 404, 'not_found');
    const mime = (version.detectedMime ?? '').split(';')[0]!.trim().toLowerCase();
    const allowed = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'text/plain']);
    if (!allowed.has(mime)) return sendError(res, 415, 'preview_not_supported');
    const path = app.storage.pathFor('blobs', version.blobKey);
    let size: number;
    try { size = (await stat(path)).size; }
    catch { app.log(`preview: blob missing for version ${version.id}`); return sendError(res, 500, 'storage_unavailable'); }
    await app.deps.repo.audit({ at: app.deps.now(), actorId: user.id, action: 'preview.started', resourceType: 'version', resourceId: version.id, outcome: 'success' });
    const headers: Record<string, string> = {
      ...DOWNLOAD_SECURITY_HEADERS,
      'Content-Type': mime,
      'Content-Disposition': attachmentHeader(file.name).replace(/^attachment/, 'inline'),
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; object-src 'none'; frame-ancestors 'self'; base-uri 'none'",
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'no-referrer',
      'Accept-Ranges': 'bytes',
      ETag: `"${version.sha256}"`,
    };
    if (app.config.xAccelPrefix !== null) {
      const key = version.blobKey;
      res.writeHead(200, { ...headers, 'X-Accel-Redirect': `${app.config.xAccelPrefix}/${key.slice(0, 2)}/${key.slice(2, 4)}/${key}` });
      return void res.end();
    }
    const range = parseRange(req.headers.range, size);
    if (range === 'invalid') { res.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}` }); return void res.end(); }
    if (range === null) { res.writeHead(200, { ...headers, 'Content-Length': String(size) }); createReadStream(path).pipe(res); }
    else { res.writeHead(206, { ...headers, 'Content-Range': `bytes ${range.start}-${range.end}/${size}`, 'Content-Length': String(range.end - range.start + 1) }); createReadStream(path, { start: range.start, end: range.end }).pipe(res); }
  });
}
