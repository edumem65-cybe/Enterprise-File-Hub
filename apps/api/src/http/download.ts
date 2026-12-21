import { createHash } from 'node:crypto';
import { verifyPassword } from '../auth/password.ts';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { readFile, stat } from 'node:fs/promises';
import { attachmentHeader, DOWNLOAD_SECURITY_HEADERS } from '../policy/content-disposition.ts';
import { verifyDownloadToken } from '../policy/tokens.ts';
import { authorizedDownloadBundle, authorizedVersionBundle, authorizedVersionPair } from '../app/files.ts';
import { createZipStream } from './zip.ts';
import { convertOfficeToPdf, isOfficePreviewCandidate, OFFICE_PREVIEW_MAX_INPUT_BYTES, OfficePreviewError } from './office-preview.ts';

let officePreviewInFlight = 0;
import type { UserRecord } from '../app/ports.ts';
import type { Ctx } from './context.ts';
import type { Router } from './router.ts';
import { clientIp, sendError, sendJson } from './util.ts';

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
  // Unauthenticated, unguessable public link. Password-protected links use HTTP Basic auth so the
  // password is sent in an Authorization header (never in the URL or server logs).
  r.add('GET', '/public-share/:token', { auth: false, csrf: false }, async (ctx: Ctx) => {
    const { app, res, req } = ctx;
    const token = ctx.params.token as string;
    if (token.length < 32 || token.length > 128) return sendError(res, 404, 'not_found');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const link = await app.deps.repo.getPublicShareLinkByTokenHash(tokenHash);
    const now = app.deps.now();
    if (link === undefined || link.revokedAt !== null || now >= link.expiresAt) return sendError(res, 404, 'not_found');
    if (link.passwordHash !== null) {
      if (!app.loginLimiter.allow(`public-share:${clientIp(req, app.config.trustProxy)}`, now)) return sendError(res, 429, 'too_many_attempts');
      const header = req.headers.authorization ?? '';
      if (!header.startsWith('Basic ')) {
        res.writeHead(401, { 'WWW-Authenticate': `Basic realm="Secure file share ${link.id}", charset="UTF-8"`, 'Cache-Control': 'no-store' });
        return void res.end();
      }
      let password = '';
      try {
        const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
        const separator = decoded.indexOf(':');
        if (separator < 0) throw new Error('invalid basic auth');
        password = decoded.slice(separator + 1);
      } catch {
        return sendError(res, 401, 'share_password_required');
      }
      if (!(await verifyPassword(password, link.passwordHash))) {
        res.writeHead(401, { 'WWW-Authenticate': `Basic realm="Secure file share ${link.id}", charset="UTF-8"`, 'Cache-Control': 'no-store' });
        return void res.end();
      }
    }
    const version = await app.deps.repo.getVersion(link.versionId);
    const file = await app.deps.repo.getFile(link.fileId);
    if (version === undefined || file === undefined || version.fileId !== file.id || version.scanState !== 'clean' || file.status !== 'active') return sendError(res, 404, 'not_found');
    const path = app.storage.pathFor('blobs', version.blobKey);
    let size: number;
    try { size = (await stat(path)).size; }
    catch { app.log(`public share: blob missing for version ${version.id}`); return sendError(res, 500, 'storage_unavailable'); }
    await app.deps.repo.audit({ at: now, actorId: null, action: 'share.public.download', resourceType: 'file', resourceId: file.id, outcome: 'success', metadata: { linkId: link.id, versionId: version.id } });
    const headers: Record<string, string> = {
      ...DOWNLOAD_SECURITY_HEADERS, 'Content-Type': 'application/octet-stream',
      'Content-Disposition': attachmentHeader(file.name), 'Accept-Ranges': 'bytes',
      ETag: `"${version.sha256}"`, 'Cache-Control': 'private, no-store',
    };
    if (app.config.xAccelPrefix !== null) {
      const key = version.blobKey;
      res.writeHead(200, { ...headers, 'X-Accel-Redirect': `${app.config.xAccelPrefix}/${key.slice(0, 2)}/${key.slice(2, 4)}/${key}` });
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
  r.add('GET', '/api/v1/files/:id/versions/compare', { auth: true }, async (ctx: Ctx) => {
    const pair = await authorizedVersionPair(ctx.app.deps, (ctx.user as UserRecord).id, ctx.params.id as string, ctx.url.searchParams.get('left') ?? '', ctx.url.searchParams.get('right') ?? '');
    if (!pair.ok) return sendError(ctx.res, pair.code === 'unauthorized' ? 401 : pair.code === 'comparison_too_large' ? 413 : pair.code === 'comparison_not_supported' ? 415 : 404, pair.code);
    const leftPath = ctx.app.storage.pathFor('blobs', pair.value.left.blobKey);
    const rightPath = ctx.app.storage.pathFor('blobs', pair.value.right.blobKey);
    let leftText: string, rightText: string;
    try {
      const [leftBytes, rightBytes] = await Promise.all([readFile(leftPath), readFile(rightPath)]);
      const decoder = new TextDecoder('utf-8', { fatal: true });
      leftText = decoder.decode(leftBytes); rightText = decoder.decode(rightBytes);
    } catch (error) {
      if (error instanceof TypeError) return sendError(ctx.res, 422, 'comparison_requires_utf8');
      return sendError(ctx.res, 500, 'storage_unavailable');
    }
    const a = leftText.split('\n'), b = rightText.split('\n');
    if (a.length > 1000 || b.length > 1000) return sendError(ctx.res, 413, 'comparison_too_many_lines');
    const dp = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
      dp[i]![j] = a[i] === b[j] ? (dp[i + 1]![j + 1] ?? 0) + 1 : Math.max(dp[i + 1]![j] ?? 0, dp[i]![j + 1] ?? 0);
    }
    const diff: string[] = [];
    let i = 0, j = 0;
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && a[i] === b[j]) { diff.push('  ' + a[i]); i++; j++; }
      else if (j < b.length && (i === a.length || (dp[i]![j + 1] ?? 0) >= (dp[i + 1]![j] ?? 0))) { diff.push('+' + b[j]); j++; }
      else { diff.push('-' + a[i]); i++; }
    }
    sendJson(ctx.res, 200, { leftVersionNo: pair.value.left.versionNo, rightVersionNo: pair.value.right.versionNo, diff: diff.join('\n'), format: 'line-diff' });
  });

  r.add('GET', '/files-versions-zip', { auth: true }, async (ctx: Ctx) => {
    const fileId = ctx.url.searchParams.get('fileId') ?? '';
    const raw = ctx.url.searchParams.get('ids') ?? '';
    const ids = raw.split(',').map((id) => id.trim()).filter(Boolean);
    const result = await authorizedVersionBundle(ctx.app.deps, (ctx.user as UserRecord).id, fileId, ids);
    if (!result.ok) return sendError(ctx.res, result.code === 'unauthorized' ? 401 : result.code === 'invalid_selection' ? 422 : result.code === 'bundle_too_large' ? 413 : 404, result.code);
    const entries = result.value.map((entry) => ({ name: entry.fileName, path: ctx.app.storage.pathFor('blobs', entry.blobKey) }));
    ctx.res.writeHead(200, {
      ...DOWNLOAD_SECURITY_HEADERS,
      'Content-Type': 'application/zip',
      'Content-Disposition': attachmentHeader('file-versions.zip'),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    const archive = Readable.from(createZipStream(entries));
    archive.on('error', (error) => ctx.res.destroy(error));
    archive.pipe(ctx.res);
  });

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
    const officeCandidate = isOfficePreviewCandidate(file.name, mime);
    if (!allowed.has(mime) && !officeCandidate) return sendError(res, 415, 'preview_not_supported');
    const path = app.storage.pathFor('blobs', version.blobKey);
    let size: number;
    try { size = (await stat(path)).size; }
    catch { app.log(`preview: blob missing for version ${version.id}`); return sendError(res, 500, 'storage_unavailable'); }

    if (officeCandidate) {
      const rendererUrl = app.config.officeRendererUrl;
      if (!rendererUrl) return sendError(res, 503, 'office_preview_unavailable');
      if (size > OFFICE_PREVIEW_MAX_INPUT_BYTES) return sendError(res, 413, 'office_preview_too_large');
      if (officePreviewInFlight >= 2) return sendError(res, 429, 'office_preview_busy');
      officePreviewInFlight++;
      try {
        const source = await readFile(path);
        const pdf = await convertOfficeToPdf(rendererUrl, file.name, source);
        await app.deps.repo.recordRecent(user.id, file.id, app.deps.now());
        await app.deps.repo.audit({ at: app.deps.now(), actorId: user.id, action: 'preview.office.completed', resourceType: 'version', resourceId: version.id, outcome: 'success' });
        const pdfName = file.name.replace(/\.[^.]+$/, '.pdf');
        res.writeHead(200, {
          ...DOWNLOAD_SECURITY_HEADERS,
          'Content-Type': 'application/pdf',
          'Content-Disposition': attachmentHeader(pdfName).replace(/^attachment/, 'inline'),
          'Content-Length': String(pdf.length),
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; object-src 'none'; frame-ancestors 'self'; base-uri 'none'",
          'X-Frame-Options': 'SAMEORIGIN',
          'Referrer-Policy': 'no-referrer',
        });
        return void res.end(pdf);
      } catch (error) {
        await app.deps.repo.audit({ at: app.deps.now(), actorId: user.id, action: 'preview.office.failed', resourceType: 'version', resourceId: version.id, outcome: 'error' });
        if (error instanceof OfficePreviewError) {
          if (error.reason === 'busy') return sendError(res, 503, 'office_preview_busy');
          if (error.reason === 'too_large') return sendError(res, 413, 'office_preview_too_large');
          return sendError(res, 422, 'office_preview_conversion_failed');
        }
        app.log(`office preview failed for version ${version.id}`);
        return sendError(res, 503, 'office_preview_unavailable');
      } finally { officePreviewInFlight--; }
    }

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
