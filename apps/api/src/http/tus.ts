import { createHash } from 'node:crypto';
import type { Hash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { open, stat, truncate } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { cancelUpload, ChunkRejected, finalizeUpload, receiveChunk, startUpload } from '../app/use-cases.ts';
import { uploadStatus } from '../app/files.ts';
import type { UploadSessionRecord, UserRecord } from '../app/ports.ts';
import { readHeader, sha256File } from '../storage/hash.ts';
import type { App, Ctx } from './context.ts';
import type { Router } from './router.ts';
import { sendError, sendNoContent, statusFor } from './util.ts';

// tus 1.0.0 (core + creation + termination + checksum), on top of the use cases: every chunk is checked
// (owner, offset, size, quota already reserved) before a single byte is written.
const TUS = { 'Tus-Resumable': '1.0.0' };
const BASE = '/files-upload';

function metadata(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of (header ?? '').split(',')) {
    const [key, value] = pair.trim().split(' ');
    if (key) out[key] = value ? Buffer.from(value, 'base64').toString('utf8') : '';
  }
  return out;
}

function tusVersionOk(ctx: Ctx): boolean {
  return ctx.req.headers['tus-resumable'] === '1.0.0';
}

function checksumHash(header: string | undefined): { hash: Hash; expected: string } | null | 'unsupported' {
  if (header === undefined) return null;
  const [algo, value] = header.trim().split(' ');
  if ((algo !== 'sha1' && algo !== 'sha256') || !value) return 'unsupported';
  return { hash: createHash(algo), expected: value };
}

// Writes one chunk at the session offset. On any failure the file is cut back to the last good offset.
// (The stream owns and closes its descriptor; fsync happens on a second one, because FileHandle#close
// never returns while a write stream created from the same handle is still attached.)
async function writeChunk(app: App, session: UploadSessionRecord, req: IncomingMessage, contentLength: bigint, checksumHeader: string | undefined): Promise<void> {
  const cs = checksumHash(checksumHeader);
  if (cs === 'unsupported') throw new ChunkRejected('checksum_unsupported');
  const path = app.storage.pathFor('incoming', session.blobKey);
  const start = Number(session.offset);
  if (session.offset > 0n) {
    const size = BigInt((await stat(path)).size); // throws when the partial file vanished
    if (size < session.offset) throw new Error('data missing before offset');
    if (size > session.offset) await truncate(path, start); // leftovers of an interrupted earlier attempt
  }
  try {
    let received = 0n;
    const counter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        received += BigInt(chunk.length);
        if (received > contentLength) return cb(new Error('body longer than declared'));
        cs?.hash.update(chunk);
        cb(null, chunk);
      },
    });
    await pipeline(req, counter, createWriteStream(path, { flags: session.offset === 0n ? 'w' : 'r+', start }));
    if (received !== contentLength) throw new Error('body shorter than declared');
    if (cs !== null && cs.hash.digest('base64') !== cs.expected) throw new ChunkRejected('checksum_mismatch');
    const fh = await open(path, 'r+');
    try {
      await fh.sync();
    } finally {
      await fh.close();
    }
  } catch (err) {
    await truncate(path, start).catch(() => undefined);
    throw err;
  }
}

// Runs after the last chunk: hash the whole file, look at its first bytes, then move it to quarantine and queue the scan.
// Not on the request path (a 4 GB hash takes minutes); the maintenance loop retries it if the process dies meanwhile.
export async function finalizeCompleted(app: App, sessionId: string): Promise<void> {
  const lock = `finalize:${sessionId}`;
  if (app.locks.has(lock)) return;
  app.locks.add(lock);
  try {
    const { deps } = app;
    const s = await deps.repo.getUpload(sessionId);
    if (s === undefined || s.state !== 'uploading' || s.offset !== s.expectedSize) return;
    const path = app.storage.pathFor('incoming', s.blobKey);
    const { sha256, size } = await sha256File(path);
    if (size !== s.expectedSize) {
      app.log(`upload ${s.id}: size on disk ${size} differs from ${s.expectedSize}, cancelling`);
      await cancelUpload(deps, s.userId, s.id);
      return;
    }
    const r = await finalizeUpload(deps, s.userId, s.id, { finalizeKey: s.id, sha256, header: await readHeader(path) });
    if (!r.ok) app.log(`upload ${s.id}: finalize refused (${r.code})`);
  } catch (err) {
    app.log(`upload ${sessionId}: finalize failed: ${(err as Error).message}`);
  } finally {
    app.locks.delete(lock);
  }
}

export function registerTus(r: Router): void {
  const open_ = { auth: false, csrf: false };
  const options = async (ctx: Ctx) =>
    sendNoContent(ctx.res, { ...TUS, 'Tus-Version': '1.0.0', 'Tus-Extension': 'creation,termination,checksum', 'Tus-Checksum-Algorithm': 'sha1,sha256', 'Tus-Max-Size': String(ctx.app.deps.config.maxFileBytes) });
  r.add('OPTIONS', BASE, open_, options);
  r.add('OPTIONS', `${BASE}/:id`, open_, options);

  r.add('POST', BASE, { auth: true }, async (ctx) => {
    if (!tusVersionOk(ctx)) return sendError(ctx.res, 412, 'tus_version_unsupported', {});
    const meta = metadata(ctx.req.headers['upload-metadata'] as string | undefined);
    const user = ctx.user as UserRecord;
    const result = await startUpload(ctx.app.deps, user.id, {
      folderId: meta.folderId ?? '',
      fileName: meta.filename ?? '',
      uploadLength: ctx.req.headers['upload-length'] as string | undefined,
      deferLength: ctx.req.headers['upload-defer-length'] as string | undefined,
      ...(meta.fileId ? { existingFileId: meta.fileId } : {}),
    });
    if (!result.ok) return sendError(ctx.res, statusFor(result.code), result.code);
    ctx.res.writeHead(201, { ...TUS, Location: `${BASE}/${result.value.sessionId}`, 'Cache-Control': 'no-store' });
    ctx.res.end();
  });

  r.add('HEAD', `${BASE}/:id`, { auth: true }, async (ctx) => {
    const st = await uploadStatus(ctx.app.deps, (ctx.user as UserRecord).id, ctx.params.id as string);
    if (!st.ok) {
      ctx.res.writeHead(404, TUS);
      return void ctx.res.end();
    }
    if (st.value.state === 'expired' || st.value.state === 'cancelled' || st.value.state === 'failed') {
      ctx.res.writeHead(410, TUS);
      return void ctx.res.end();
    }
    ctx.res.writeHead(200, { ...TUS, 'Upload-Offset': String(st.value.offset), 'Upload-Length': String(st.value.size), 'Cache-Control': 'no-store' });
    ctx.res.end();
  });

  r.add('PATCH', `${BASE}/:id`, { auth: true }, async (ctx) => {
    const { app, req, res } = ctx;
    if (!tusVersionOk(ctx)) return sendError(res, 412, 'tus_version_unsupported');
    const id = ctx.params.id as string;
    if (app.locks.has(id)) {
      req.resume();
      return sendError(res, 423, 'upload_busy');
    }
    app.locks.add(id);
    try {
      const h = req.headers;
      const result = await receiveChunk(
        app.deps,
        (ctx.user as UserRecord).id,
        id,
        { contentType: h['content-type'], uploadOffset: h['upload-offset'] as string | undefined, contentLength: h['content-length'] },
        (session) => writeChunk(app, session, req, BigInt(h['content-length'] as string), h['upload-checksum'] as string | undefined),
      );
      if (!result.ok) {
        if (!req.readableEnded) req.resume();
        return sendError(res, statusFor(result.code), result.code);
      }
      res.writeHead(204, { ...TUS, 'Upload-Offset': String(result.value.offset) });
      res.end();
      const session = await app.deps.repo.getUpload(id);
      if (session !== undefined && session.offset === session.expectedSize) void finalizeCompleted(app, id);
    } finally {
      app.locks.delete(id);
    }
  });

  r.add('DELETE', `${BASE}/:id`, { auth: true }, async (ctx) => {
    const result = await cancelUpload(ctx.app.deps, (ctx.user as UserRecord).id, ctx.params.id as string);
    if (!result.ok) return sendError(ctx.res, statusFor(result.code), result.code);
    sendNoContent(ctx.res, TUS);
  });
}
