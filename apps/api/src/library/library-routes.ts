import type { IncomingMessage } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { attachmentHeader, DOWNLOAD_SECURITY_HEADERS } from '../policy/content-disposition.ts';
import type { Deps, UserRecord } from '../app/ports.ts';
import { verifyPassword } from '../auth/password.ts';
import type { Ctx } from '../http/context.ts';
import type { Router } from '../http/router.ts';
import { sendError, sendJson } from '../http/util.ts';
import { LibraryError, type createLibraryService } from './service.ts';
import type { PublicationRecord } from './ports.ts';
import type { Viewer } from './policy.ts';

// HTTP routes for the public library. The service is supplied by the composition root, so this file has no
// database or wiring code of its own. Responses never include other people's private paths or tokens.

export type LibraryService = ReturnType<typeof createLibraryService>;

export type LibraryRouteDeps = {
  service: (ctx: Ctx) => LibraryService;
};

const CODE_STATUS: Record<string, number> = {
  forbidden: 403,
  password_invalid: 403,
  not_found: 404,
  category_not_found: 404,
  target_not_found: 404,
  invalid_name: 422,
  invalid_body: 422,
  invalid_scope: 422,
  name_taken: 409,
  cycle: 409,
  has_children: 409,
  in_use: 409,
  not_clean: 409,
  already_published: 409,
  folder_download_not_supported: 422,
};

function fail(ctx: Ctx, error: unknown): void {
  if (error instanceof LibraryError) {
    sendError(ctx.res, CODE_STATUS[error.code] ?? 400, error.code);
    return;
  }
  throw error;
}

const MAX_BODY = 64 * 1024;

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > MAX_BODY) throw new LibraryError('invalid_body');
    chunks.push(buf);
  }
  if (size === 0) return {};
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new LibraryError('invalid_body');
    return parsed as Record<string, unknown>;
  } catch {
    throw new LibraryError('invalid_body');
  }
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
const viewerOf = (ctx: Ctx): Viewer => {
  const u = ctx.user as UserRecord;
  return { id: u.id, role: u.role as Viewer['role'] };
};
const parseTime = (v: string | null, fallback: number): number => {
  if (!v) return fallback;
  const n = Date.parse(v);
  return Number.isFinite(n) ? n : fallback;
};

// Names of the published targets, read from the main store at request time (the publication keeps only ids).
// Missing or deleted targets get an empty name instead of failing the whole listing.
async function targetNames(deps: Deps, pubs: PublicationRecord[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const p of pubs) {
    const key = `${p.targetKind}:${p.targetId}`;
    if (names.has(key)) continue;
    if (p.targetKind === 'file') {
      const file = await deps.repo.getFile(p.targetId);
      names.set(key, file?.name ?? '');
    } else {
      const folder = await deps.repo.getFolderFull(p.targetId);
      names.set(key, folder?.name ?? '');
    }
  }
  return names;
}

export function registerLibraryRoutes(r: Router, deps: LibraryRouteDeps): void {
  // ---- public: no account needed ----

  // Children of a category; no parent lists the top level.
  r.add('GET', '/api/v1/library/categories', { auth: false, csrf: false }, async (ctx: Ctx) => {
    try {
      const parent = ctx.url.searchParams.get('parent');
      const rows = await deps.service(ctx).listChildren(parent && parent.length > 0 ? parent : null);
      sendJson(ctx.res, 200, rows.map((c) => ({ id: c.id, parentId: c.parentId, name: c.name, sortOrder: c.sortOrder })));
    } catch (error) {
      fail(ctx, error);
    }
  });

  // Approved, active publications under a category (at any depth below it), with their names.
  r.add('GET', '/api/v1/library/categories/:id/contents', { auth: false, csrf: false }, async (ctx: Ctx) => {
    try {
      const rows = await deps.service(ctx).listPublic(ctx.params.id as string);
      const names = await targetNames(ctx.app.deps, rows);
      sendJson(ctx.res, 200, rows.map((p) => ({
        id: p.id,
        categoryId: p.categoryId,
        targetKind: p.targetKind,
        name: names.get(`${p.targetKind}:${p.targetId}`) ?? '',
        publishedAt: p.publishedAt,
      })));
    } catch (error) {
      fail(ctx, error);
    }
  });

  // Anonymous download of a published file. Folder publications are downloaded as a bundle in a later step.
  r.add('GET', '/api/v1/library/publications/:id/download', { auth: false, csrf: false }, async (ctx: Ctx) => {
    const { app, res } = ctx;
    try {
      const service = deps.service(ctx);
      const pub = await service.getPublicPublication(ctx.params.id as string);
      if (pub.targetKind !== 'file' || pub.versionId === null) return sendError(res, 422, 'folder_download_not_supported');
      const version = await app.deps.repo.getVersion(pub.versionId);
      const file = version === undefined ? undefined : await app.deps.repo.getFile(version.fileId);
      if (version === undefined || file === undefined || version.scanState !== 'clean' || file.status !== 'active') {
        return sendError(res, 404, 'not_found');
      }
      const path = app.storage.pathFor('blobs', version.blobKey);
      let size: number;
      try {
        size = (await stat(path)).size;
      } catch {
        app.log(`library: blob missing for version ${version.id}`);
        return sendError(res, 500, 'storage_unavailable');
      }
      await service.recordDownload(pub.id);
      await app.deps.repo.audit({ at: app.deps.now(), actorId: null, action: 'library.download', resourceType: 'file', resourceId: file.id, outcome: 'success', metadata: { publicationId: pub.id, versionId: version.id } });
      res.writeHead(200, {
        ...DOWNLOAD_SECURITY_HEADERS,
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': attachmentHeader(file.name),
        'Content-Length': String(size),
        'Cache-Control': 'private, no-store',
        ETag: `"${version.sha256}"`,
      });
      createReadStream(path).pipe(res);
    } catch (error) {
      fail(ctx, error);
    }
  });

  // ---- signed-in: publish and manage (rules are in the service) ----

  r.add('POST', '/api/v1/library/publications', { auth: true }, async (ctx: Ctx) => {
    try {
      const body = await readBody(ctx.req);
      const targetKind = body.targetKind === 'folder' ? 'folder' : body.targetKind === 'file' ? 'file' : null;
      const targetId = str(body.targetId);
      const categoryId = str(body.categoryId);
      if (!targetKind || !targetId || !categoryId) throw new LibraryError('invalid_body');
      const pub = await deps.service(ctx).publish(viewerOf(ctx), { targetKind, targetId, categoryId });
      sendJson(ctx.res, 201, { id: pub.id, status: pub.status, categoryId: pub.categoryId, targetKind: pub.targetKind });
    } catch (error) {
      fail(ctx, error);
    }
  });

  // Security confirmation: the owner or a manager/admin with visibility confirms the publication.
  // The user must re-enter their password; a wrong password is refused and recorded in the audit log.
  r.add('POST', '/api/v1/library/publications/:id/confirm', { auth: true }, async (ctx: Ctx) => {
    try {
      const body = await readBody(ctx.req);
      const password = typeof body.password === 'string' ? body.password : '';
      if (password.length === 0) throw new LibraryError('invalid_body');
      const actor = viewerOf(ctx);
      const user = await ctx.app.deps.repo.getUser(actor.id);
      const ok = user?.passwordHash ? await verifyPassword(password, user.passwordHash) : false;
      if (!ok) {
        await ctx.app.deps.repo.audit({ at: ctx.app.deps.now(), actorId: actor.id, action: 'library.confirm', resourceType: 'publication', resourceId: ctx.params.id as string, outcome: 'denied', metadata: { reason: 'password_invalid' } });
        throw new LibraryError('password_invalid');
      }
      await deps.service(ctx).confirm(actor, ctx.params.id as string);
      await ctx.app.deps.repo.audit({ at: ctx.app.deps.now(), actorId: actor.id, action: 'library.confirm', resourceType: 'publication', resourceId: ctx.params.id as string, outcome: 'success' });
      sendJson(ctx.res, 200, { ok: true });
    } catch (error) {
      fail(ctx, error);
    }
  });

  r.add('PATCH', '/api/v1/library/publications/:id', { auth: true }, async (ctx: Ctx) => {
    try {
      const body = await readBody(ctx.req);
      const categoryId = str(body.categoryId);
      if (!categoryId) throw new LibraryError('invalid_body');
      await deps.service(ctx).retarget(viewerOf(ctx), ctx.params.id as string, categoryId);
      sendJson(ctx.res, 200, { ok: true });
    } catch (error) {
      fail(ctx, error);
    }
  });

  r.add('DELETE', '/api/v1/library/publications/:id', { auth: true }, async (ctx: Ctx) => {
    try {
      await deps.service(ctx).withdraw(viewerOf(ctx), ctx.params.id as string);
      sendJson(ctx.res, 200, { ok: true });
    } catch (error) {
      fail(ctx, error);
    }
  });

  // Dashboard: scope=mine (own) or all (everything the viewer may see), with names of the targets.
  r.add('GET', '/api/v1/library/publications', { auth: true }, async (ctx: Ctx) => {
    try {
      const scope = ctx.url.searchParams.get('scope') ?? 'all';
      if (scope !== 'mine' && scope !== 'all') throw new LibraryError('invalid_scope');
      const rows = await deps.service(ctx).listForDashboard(viewerOf(ctx), scope);
      const names = await targetNames(ctx.app.deps, rows);
      sendJson(ctx.res, 200, rows.map((p) => ({
        id: p.id,
        categoryId: p.categoryId,
        targetKind: p.targetKind,
        targetId: p.targetId,
        name: names.get(`${p.targetKind}:${p.targetId}`) ?? '',
        publisherId: p.publisherId,
        status: p.status,
        publishedAt: p.publishedAt,
        confirmedAt: p.confirmedAt,
        unpublishedAt: p.unpublishedAt,
      })));
    } catch (error) {
      fail(ctx, error);
    }
  });

  r.add('GET', '/api/v1/library/stats', { auth: true }, async (ctx: Ctx) => {
    try {
      const now = Date.now();
      const from = parseTime(ctx.url.searchParams.get('from'), now - 30 * 86_400_000);
      const to = parseTime(ctx.url.searchParams.get('to'), now);
      if (from > to) throw new LibraryError('invalid_body');
      sendJson(ctx.res, 200, await deps.service(ctx).stats(viewerOf(ctx), from, to));
    } catch (error) {
      fail(ctx, error);
    }
  });

  // ---- super admin: category tree ----

  r.add('POST', '/api/v1/admin/library/categories', { auth: true }, async (ctx: Ctx) => {
    try {
      const body = await readBody(ctx.req);
      const name = str(body.name);
      if (!name) throw new LibraryError('invalid_name');
      const parentId = body.parentId === null || body.parentId === undefined ? null : str(body.parentId);
      const sortOrder = typeof body.sortOrder === 'number' && Number.isInteger(body.sortOrder) ? body.sortOrder : undefined;
      const created = await deps.service(ctx).createCategory(viewerOf(ctx), { parentId, name, sortOrder });
      sendJson(ctx.res, 201, { id: created.id, parentId: created.parentId, name: created.name, sortOrder: created.sortOrder });
    } catch (error) {
      fail(ctx, error);
    }
  });

  // Move a category under another parent (or to the top level with parentId null). Renaming is a later step.
  r.add('PATCH', '/api/v1/admin/library/categories/:id', { auth: true }, async (ctx: Ctx) => {
    try {
      const body = await readBody(ctx.req);
      if (!('parentId' in body)) throw new LibraryError('invalid_body');
      const parentId = body.parentId === null ? null : str(body.parentId);
      if (body.parentId !== null && parentId === null) throw new LibraryError('invalid_body');
      await deps.service(ctx).moveCategory(viewerOf(ctx), ctx.params.id as string, parentId);
      sendJson(ctx.res, 200, { ok: true });
    } catch (error) {
      fail(ctx, error);
    }
  });

  r.add('DELETE', '/api/v1/admin/library/categories/:id', { auth: true }, async (ctx: Ctx) => {
    try {
      await deps.service(ctx).archiveCategory(viewerOf(ctx), ctx.params.id as string);
      sendJson(ctx.res, 200, { ok: true });
    } catch (error) {
      fail(ctx, error);
    }
  });
}
