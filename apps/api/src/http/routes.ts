import { randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { hashToken, loginLocal, newSession } from '../auth/login.ts';
import { checkPasswordPolicy, hashPassword } from '../auth/password.ts';
import * as admin from '../app/admin.ts';
import * as files from '../app/files.ts';
import type { UserRecord } from '../app/ports.ts';
import { issueDownload } from '../app/use-cases.ts';
import { canShareWith, decideContentAccess } from '../policy/access-policy.ts';
import type { ContentPermission } from '../policy/types.ts';
import type { Ctx } from './context.ts';
import { fileDto, folderDto, shareDto, userDto, usageDto, versionDto } from './dto.ts';
import type { Router } from './router.ts';
import { SESSION_COOKIE } from './session.ts';
import { clientIp, HttpError, readBody, readJson, sendError, sendJson, sendNoContent, sendResult, serializeCookie, str } from './util.ts';

const me = (ctx: Ctx): UserRecord => ctx.user as UserRecord;

async function documentFileAccess(ctx: Ctx, fileId: string, permission: ContentPermission) {
  const actor = me(ctx);
  const file = await ctx.app.deps.repo.getFile(fileId);
  const owner = file ? await ctx.app.deps.repo.getUser(file.ownerId) : undefined;
  if (!file || !owner || file.status !== 'active') return undefined;
  const decision = decideContentAccess({ actor, owner, permission,
    aclPermissions: await ctx.app.deps.repo.folderPermissions(actor.id, file.folderId),
    sharePermissions: await ctx.app.deps.repo.sharePermissions(actor.id, file.id) });
  return decision.allowed ? { file, owner } : undefined;
}

function parseBigInt(v: unknown): bigint | null {
  const s = typeof v === 'number' ? String(v) : typeof v === 'string' ? v : '';
  return /^[0-9]{1,18}$/.test(s) ? BigInt(s) : null;
}

function stringFields(body: Record<string, unknown>): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(body)) if (typeof v === 'string' || typeof v === 'number') out[k] = String(v);
  return out;
}

function sameOrigin(ctx: Ctx): boolean {
  const origin = ctx.req.headers.origin;
  if (origin === undefined) return true;
  const host = ctx.req.headers.host ?? '';
  return origin === `http://${host}` || origin === `https://${host}` || ctx.app.config.allowedOrigins.includes(origin);
}

export function registerHealth(r: Router): void {
  const PUBLIC = { auth: false, csrf: false };
  r.add('GET', '/health/live', PUBLIC, async (ctx) => sendJson(ctx.res, 200, { status: 'ok' }));
  r.add('GET', '/health/ready', PUBLIC, async (ctx) => {
    try {
      await ctx.app.deps.repo.metrics();
      sendJson(ctx.res, 200, { status: 'ok' });
    } catch {
      sendJson(ctx.res, 503, { status: 'unavailable' });
    }
  });
  r.add('GET', '/metrics', PUBLIC, async (ctx) => {
    const token = ctx.app.config.metricsToken;
    const given = (ctx.req.headers.authorization ?? '').replace(/^Bearer /, '');
    const ip = ctx.req.socket.remoteAddress ?? '';
    const allowed =
      token !== null ? given.length === token.length && timingSafeEqual(Buffer.from(given), Buffer.from(token)) : ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
    if (!allowed) return sendError(ctx.res, 403, 'forbidden');
    const m = await ctx.app.deps.repo.metrics();
    const lines = [
      ['file_open_uploads', m.openUploads], ['file_scan_queue', m.queuedScanJobs], ['file_versions_quarantined', m.quarantinedVersions],
      ['file_versions_rejected', m.rejectedVersions], ['file_versions_failed', m.failedVersions], ['file_users_active', m.activeUsers],
      ['file_files_active', m.activeFiles], ['file_used_bytes', m.usedBytes],
    ].map(([name, value]) => `# TYPE ${name} gauge\n${name} ${String(value)}`);
    ctx.res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4' });
    ctx.res.end(lines.join('\n') + '\n');
  });
}

export function registerRoutes(r: Router): void {
  const A = { auth: true };
  const PUBLIC = { auth: false, csrf: false };

  // ------------------------------------------------------------ authentication
  r.add('POST', '/api/v1/auth/login', PUBLIC, async (ctx) => {
    const { deps, config, loginLimiter } = ctx.app;
    if (!sameOrigin(ctx)) return sendError(ctx.res, 403, 'csrf_invalid');
    const body = await readJson(ctx.req, 10_000);
    const email = (str(body.email) ?? '').trim().toLowerCase();
    const password = str(body.password) ?? '';
    const now = deps.now();
    if (!loginLimiter.allow(`ip:${clientIp(ctx.req, config.trustProxy)}`, now) || !loginLimiter.allow(`mail:${email}`, now)) {
      return sendError(ctx.res, 429, 'too_many_attempts');
    }
    if (email === '' || password === '' || password.length > 1024) return sendError(ctx.res, 401, 'invalid_credentials');
    const result = await loginLocal(deps.repo, email, password, now);
    if (!result.ok) return sendError(ctx.res, 401, 'invalid_credentials'); // one answer for every kind of failure
    const s = newSession(now, config.sessionTtlMs);
    const userAgent = String(ctx.req.headers['user-agent'] ?? '').slice(0, 512) || null;
    const deviceLabel = userAgent === null ? 'دستگاه ناشناس' : /iphone|ipad/i.test(userAgent) ? 'Apple iOS' : /android/i.test(userAgent) ? 'Android' : /windows/i.test(userAgent) ? 'Windows' : /macintosh|mac os/i.test(userAgent) ? 'macOS' : /linux/i.test(userAgent) ? 'Linux' : 'مرورگر دیگر';
    const rawIp = clientIp(ctx.req, config.trustProxy);
    const ip = isIP(rawIp) ? rawIp : null;
    await deps.repo.createSession({ id: deps.newId(), userId: result.userId, tokenHash: s.tokenHash, csrfSecret: s.csrfSecret, createdAt: now, lastSeenAt: now, expiresAt: s.expiresAt, revokedAt: null, ipAddress: ip, userAgent, deviceLabel });
    const user = (await deps.repo.getUser(result.userId)) as UserRecord;
    sendJson(
      ctx.res, 200,
      { user: userDto(user), usage: usageDto(await deps.repo.getUsage(user.id)), csrfToken: s.csrfSecret, mustChangePassword: result.mustChangePassword },
      { 'Set-Cookie': serializeCookie(SESSION_COOKIE, s.token, { maxAgeSec: Math.floor(config.sessionTtlMs / 1000), secure: config.cookieSecure }) },
    );
  });


  r.add('POST', '/api/v1/auth/password-reset/request', PUBLIC, async (ctx) => {
    if (!sameOrigin(ctx)) return sendError(ctx.res, 403, 'csrf_invalid');
    const { deps, config, loginLimiter } = ctx.app;
    const body = await readJson(ctx.req, 10_000);
    const email = (str(body.email) ?? '').trim().toLowerCase();
    const rawIp = clientIp(ctx.req, config.trustProxy);
    const ip = isIP(rawIp) ? rawIp : null;
    const now = deps.now();
    if (!loginLimiter.allow(`password-reset:ip:${ip}`, now) || !loginLimiter.allow(`password-reset:email:${email}`, now)) {
      return sendError(ctx.res, 429, 'too_many_attempts');
    }
    if (!config.mailApiUrl || !config.mailApiKey || !config.mailFrom || !config.publicAppUrl) {
      return sendError(ctx.res, 503, 'password_recovery_unavailable');
    }
    // Always return the same response whether or not the account exists.
    const user = email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? await deps.repo.findUserByEmail(email) : undefined;
    if (user && user.status === 'active' && user.passwordHash !== null) {
      const token = randomBytes(32).toString('base64url');
      const reset = new URL('/reset-password', config.publicAppUrl);
      reset.searchParams.set('token', token);
      await deps.repo.insertPasswordResetToken({
        id: deps.newId(), userId: user.id, tokenHash: hashToken(token), expiresAt: now + 30 * 60_000,
        consumedAt: null, requestedIp: ip, createdAt: now,
      });
      try {
        const response = await fetch(config.mailApiUrl, {
          method: 'POST',
          headers: { Authorization: `Bearer ${config.mailApiKey}`, 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({
            from: config.mailFrom, to: [user.email], subject: 'Password reset request',
            text: `A password reset was requested for your account. This one-time link expires in 30 minutes: ${reset.toString()} If you did not request this, ignore this email.`,
            html: `<p>A password reset was requested for your account.</p><p><a href="${reset.toString()}">Reset your password</a></p><p>This one-time link expires in 30 minutes. If you did not request this, ignore this email.</p>`,
          }),
        });
        if (!response.ok) ctx.app.log(`password reset email delivery failed: HTTP ${response.status}`);
      } catch (error) {
        ctx.app.log(`password reset email delivery failed: ${error instanceof Error ? error.message : 'unknown error'}`);
      }
      await deps.repo.audit({ at: now, actorId: user.id, action: 'password.reset.request', outcome: 'success', metadata: { channel: 'email' } });
    }
    sendJson(ctx.res, 202, { accepted: true, message: 'If the account is eligible, a reset link will be sent.' });
  });

  r.add('POST', '/api/v1/auth/password-reset/complete', PUBLIC, async (ctx) => {
    if (!sameOrigin(ctx)) return sendError(ctx.res, 403, 'csrf_invalid');
    const body = await readJson(ctx.req, 10_000);
    const token = str(body.token) ?? '';
    const password = str(body.newPassword) ?? '';
    if (token.length < 32 || token.length > 128) return sendError(ctx.res, 400, 'invalid_reset_token');
    if (password.length > 128) return sendError(ctx.res, 422, 'weak_password');
    const tokenHash = hashToken(token);
    // Validate first, then atomically consume the token; weak-password retries must not burn a valid link.
    const now = ctx.app.deps.now();
    const reset = await ctx.app.deps.repo.getPasswordResetToken(tokenHash, now);
    if (!reset) return sendError(ctx.res, 400, 'invalid_reset_token');
    const user = await ctx.app.deps.repo.getUser(reset.userId);
    if (!user || user.status !== 'active') return sendError(ctx.res, 400, 'invalid_reset_token');
    const issues = checkPasswordPolicy(password, user.email);
    if (issues.length) return sendError(ctx.res, 422, 'weak_password', { errors: issues.map((code) => ({ field: 'newPassword', code })) });
    const tokenOwner = await ctx.app.deps.repo.consumePasswordResetToken(tokenHash, now);
    if (tokenOwner !== user.id) return sendError(ctx.res, 400, 'invalid_reset_token');
    await ctx.app.deps.repo.updateUser({ ...user, passwordHash: await hashPassword(password), mustChangePassword: false, failedLoginCount: 0, lockedUntil: null });
    await ctx.app.deps.repo.revokeUserSessions(user.id, null, ctx.app.deps.now());
    await ctx.app.deps.repo.audit({ at: ctx.app.deps.now(), actorId: user.id, action: 'password.reset.complete', outcome: 'success' });
    sendJson(ctx.res, 200, { reset: true });
  });

  r.add('POST', '/api/v1/auth/logout', { auth: true, allowPasswordChange: true }, async (ctx) => {
    await ctx.app.deps.repo.revokeSession((ctx.session as NonNullable<Ctx['session']>).id, ctx.app.deps.now());
    sendNoContent(ctx.res, { 'Set-Cookie': serializeCookie(SESSION_COOKIE, '', { maxAgeSec: 0, secure: ctx.app.config.cookieSecure }) });
  });

  r.add('GET', '/api/v1/auth/me', { auth: true, allowPasswordChange: true }, async (ctx) => {
    sendJson(ctx.res, 200, {
      user: userDto(me(ctx)),
      usage: usageDto(await ctx.app.deps.repo.getUsage(me(ctx).id)),
      csrfToken: (ctx.session as NonNullable<Ctx['session']>).csrfSecret,
      mustChangePassword: me(ctx).mustChangePassword,
    });
  });

  r.add('POST', '/api/v1/auth/change-password', { auth: true, allowPasswordChange: true }, async (ctx) => {
    const body = await readJson(ctx.req, 10_000);
    const result = await admin.changeOwnPassword(ctx.app.deps, me(ctx).id, (ctx.session as NonNullable<Ctx['session']>).id, str(body.currentPassword) ?? '', str(body.newPassword) ?? '');
    sendResult(ctx.res, result, 204);
  });

  // ------------------------------------------------------------ users, organisation, quota
  r.add('GET', '/api/v1/document-reviewers', A, async (ctx) => {
    const actor=me(ctx);
    if(actor.role!=='user'){
      const result=await admin.listUsers(ctx.app.deps,actor.id,undefined,100,0);
      return sendResult(ctx.res,result,200,(rows)=>rows.filter(x=>x.user.status==='active').map(x=>userDto(x.user)));
    }
    const candidates:UserRecord[]=[];
    if(actor.managedBy){const manager=await ctx.app.deps.repo.getUser(actor.managedBy);if(manager?.status==='active')candidates.push(manager);
      if(manager?.managedBy){const top=await ctx.app.deps.repo.getUser(manager.managedBy);if(top?.role==='super_admin'&&top.status==='active')candidates.push(top);}}
    sendJson(ctx.res,200,candidates.map(userDto));
  });

  r.add('GET', '/api/v1/users', A, async (ctx) => {
    const q = ctx.url.searchParams;
    const result = await admin.listUsers(ctx.app.deps, me(ctx).id, q.get('q') ?? undefined, Number(q.get('limit') ?? 50), Number(q.get('offset') ?? 0));
    sendResult(ctx.res, result, 200, (rows) => rows.map((x) => ({ ...userDto(x.user), usage: usageDto(x.usage) })));
  });

  r.add('POST', '/api/v1/users', A, async (ctx) => {
    const body = await readJson(ctx.req);
    const result = await admin.createUserWithPassword(ctx.app.deps, me(ctx).id, stringFields(body), str(body.parentId));
    sendResult(ctx.res, result, 201);
  });

  r.add('POST', '/api/v1/users/import', A, async (ctx) => {
    const ct = ctx.req.headers['content-type'] ?? '';
    const raw = await readBody(ctx.req, 5_000_000);
    const csv = ct.includes('json') ? (str((JSON.parse(raw.toString('utf8')) as Record<string, unknown>).csv) ?? '') : raw.toString('utf8');
    sendResult(ctx.res, await admin.importUsers(ctx.app.deps, me(ctx).id, csv), 200);
  });

  r.add('PATCH', '/api/v1/users/:id/limits', A, async (ctx) => {
    const body = await readJson(ctx.req);
    const quota = parseBigInt(body.quotaBytes);
    const maxFiles = Number(body.maxFiles);
    if (quota === null) return sendError(ctx.res, 422, 'validation', { errors: [{ field: 'quotaBytes', code: 'invalid' }] });
    sendResult(ctx.res, await admin.setUserLimits(ctx.app.deps, me(ctx).id, ctx.params.id as string, quota, maxFiles), 204);
  });
  r.add('POST', '/api/v1/users/:id/disable', A, async (ctx) => sendResult(ctx.res, await admin.setUserStatus(ctx.app.deps, me(ctx).id, ctx.params.id as string, 'disabled'), 204));
  r.add('POST', '/api/v1/users/:id/enable', A, async (ctx) => sendResult(ctx.res, await admin.setUserStatus(ctx.app.deps, me(ctx).id, ctx.params.id as string, 'active'), 204));
  r.add('POST', '/api/v1/users/:id/reset-password', A, async (ctx) => sendResult(ctx.res, await admin.resetPassword(ctx.app.deps, me(ctx).id, ctx.params.id as string), 200));
  r.add('POST', '/api/v1/users/:id/manager', A, async (ctx) => {
    const body = await readJson(ctx.req);
    sendResult(ctx.res, await admin.reassignUserManager(ctx.app.deps, me(ctx).id, ctx.params.id as string, str(body.managerId) ?? ''), 204);
  });
  r.add('POST', '/api/v1/users/:id/revoke-sessions', A, async (ctx) =>
    sendResult(ctx.res, await admin.revokeManagedUserSessions(ctx.app.deps, me(ctx).id, ctx.params.id as string), 204),
  );
  r.add('GET', '/api/v1/users/:id/sessions', A, async (ctx) =>
    sendResult(ctx.res, await admin.listManagedUserSessions(ctx.app.deps, me(ctx).id, ctx.params.id as string), 200, (rows) =>
      rows.map((session) => ({ id: session.id, createdAt: session.createdAt, lastSeenAt: session.lastSeenAt, expiresAt: session.expiresAt, revokedAt: session.revokedAt, ipAddress: session.ipAddress ?? null, userAgent: session.userAgent ?? null, deviceLabel: session.deviceLabel ?? null })),
    ),
  );
  r.add('DELETE', '/api/v1/users/:id/sessions/:sessionId', A, async (ctx) =>
    sendResult(ctx.res, await admin.revokeManagedUserSession(ctx.app.deps, me(ctx).id, ctx.params.id as string, ctx.params.sessionId as string), 204),
  );

  r.add('GET', '/api/v1/org-units', A, async (ctx) => sendResult(ctx.res, await admin.listOrgUnits(ctx.app.deps, me(ctx).id)));
  r.add('GET', '/api/v1/groups', A, async (ctx) => sendResult(ctx.res, await admin.listOrganizationGroups(ctx.app.deps, me(ctx).id)));
  r.add('GET', '/api/v1/custom-roles', A, async (ctx) => sendResult(ctx.res, await admin.listCustomRoleProfiles(ctx.app.deps, me(ctx).id)));
  r.add('POST', '/api/v1/custom-roles', A, async (ctx) => {
    const body = await readJson(ctx.req);
    const permissions = Array.isArray(body.permissions) ? body.permissions.filter((p): p is string => typeof p === 'string') : [];
    const denyPermissions = Array.isArray(body.denyPermissions) ? body.denyPermissions.filter((p): p is string => typeof p === 'string') : [];
    sendResult(ctx.res, await admin.createCustomRoleProfile(ctx.app.deps, me(ctx).id, str(body.name) ?? '', str(body.baseRole) ?? '', permissions, denyPermissions), 201);
  });
  r.add('PUT', '/api/v1/users/:id/custom-role', A, async (ctx) => {
    const body = await readJson(ctx.req);
    sendResult(ctx.res, await admin.assignCustomRoleProfile(ctx.app.deps, me(ctx).id, ctx.params.id as string, str(body.roleId) ?? null), 204);
  });
  r.add('POST', '/api/v1/groups', A, async (ctx) => {
    const body = await readJson(ctx.req);
    const members = Array.isArray(body.memberIds) ? body.memberIds.filter((id): id is string => typeof id === 'string') : [];
    sendResult(ctx.res, await admin.createOrganizationGroup(ctx.app.deps, me(ctx).id, str(body.name) ?? '', members), 201);
  });
  r.add('PUT', '/api/v1/groups/:id/members', A, async (ctx) => {
    const body = await readJson(ctx.req);
    const members = Array.isArray(body.memberIds) ? body.memberIds.filter((id): id is string => typeof id === 'string') : [];
    sendResult(ctx.res, await admin.updateOrganizationGroupMembers(ctx.app.deps, me(ctx).id, ctx.params.id as string, members), 204);
  });
  r.add('POST', '/api/v1/org-units', A, async (ctx) => {
    const body = await readJson(ctx.req);
    sendResult(ctx.res, await admin.createOrgUnit(ctx.app.deps, me(ctx).id, str(body.name) ?? '', str(body.parentId) ?? null), 201);
  });
  r.add('GET', '/api/v1/quota-profiles', A, async (ctx) => sendResult(ctx.res, await admin.listQuotaProfiles(ctx.app.deps, me(ctx).id)));
  r.add('PUT', '/api/v1/quota-profiles', A, async (ctx) => {
    const body = await readJson(ctx.req);
    const quota = parseBigInt(body.quotaBytes);
    if (quota === null) return sendError(ctx.res, 422, 'validation', { errors: [{ field: 'quotaBytes', code: 'invalid' }] });
    sendResult(ctx.res, await admin.saveQuotaProfile(ctx.app.deps, me(ctx).id, { name: str(body.name) ?? '', quotaBytes: quota, maxFiles: Number(body.maxFiles) }), 204);
  });

  // People the current user may share with (same region), for the share dialog.
  r.add('GET', '/api/v1/share-targets', A, async (ctx) => {
    const { repo } = ctx.app.deps;
    const user = me(ctx);
    let candidates: UserRecord[] = [];
    if (user.role === 'user') {
      if (user.managedBy !== null) {
        const manager = await repo.getUser(user.managedBy);
        const peers = await Promise.all((await repo.listManagedUserIds(user.managedBy)).map((id) => repo.getUser(id)));
        candidates = [manager, ...peers].filter((x): x is UserRecord => x !== undefined);
      }
    } else {
      candidates = await repo.listUsers(user.role === 'super_admin' ? { kind: 'all' } : { kind: 'managed_by', managerId: user.id }, ctx.url.searchParams.get('q') ?? undefined, 100, 0);
    }
    const people = candidates.filter((c) => canShareWith(user, c)).map((c) => ({ id: c.id, firstName: c.firstName, lastName: c.lastName, email: c.email, kind: 'user' }));
    const groups = (await repo.listGroups(user.orgUnitId ?? user.orgUnit)).map((g) => ({ id: `group:${g.id}`, firstName: g.name, lastName: '', email: 'گروه سازمانی', kind: 'group' }));
    sendJson(ctx.res, 200, [...people, ...groups]);
  });

  // ------------------------------------------------------------ folders and files
  const browseHandler = async (ctx: Ctx, folderId: string | null) => {
    const result = await files.browse(ctx.app.deps, me(ctx).id, folderId, ctx.url.searchParams.get('owner') ?? undefined);
    sendResult(ctx.res, result, 200, (v) => ({
      folder: v.folder === null ? null : folderDto(v.folder),
      breadcrumb: v.breadcrumb,
      folders: v.folders.map(folderDto),
      files: v.files.map(fileDto),
    }));
  };
  r.add('GET', '/api/v1/folders', A, (ctx) => browseHandler(ctx, null));
  r.add('GET', '/api/v1/folders/:id', A, (ctx) => browseHandler(ctx, ctx.params.id as string));
  r.add('POST', '/api/v1/folders', A, async (ctx) => {
    const body = await readJson(ctx.req);
    sendResult(ctx.res, await files.createFolder(ctx.app.deps, me(ctx).id, str(body.parentId) ?? null, str(body.name) ?? ''), 201);
  });
  r.add('POST', '/api/v1/folders/:id/copy', A, async (ctx) => {
    const body = await readJson(ctx.req);
    sendResult(ctx.res, await files.copyFolder(ctx.app.deps, me(ctx).id, ctx.params.id as string, str(body.targetFolderId) ?? null), 201);
  });
  r.add('PATCH', '/api/v1/folders/:id', A, async (ctx) => {
    const body = await readJson(ctx.req);
    const id = ctx.params.id as string;
    if (typeof body.name === 'string') {
      const renamed = await files.renameFolder(ctx.app.deps, me(ctx).id, id, body.name);
      if (!renamed.ok) return sendResult(ctx.res, renamed);
    }
    if ('parentId' in body) {
      const moved = await files.moveFolder(ctx.app.deps, me(ctx).id, id, str(body.parentId) ?? null);
      if (!moved.ok) return sendResult(ctx.res, moved);
    }
    sendNoContent(ctx.res);
  });
  r.add('DELETE', '/api/v1/folders/:id', A, async (ctx) => sendResult(ctx.res, await files.deleteFolder(ctx.app.deps, me(ctx).id, ctx.params.id as string), 204));

  r.add('GET', '/api/v1/files/search', A, async (ctx) => sendResult(ctx.res, await files.searchFiles(ctx.app.deps, me(ctx).id, ctx.url.searchParams.get('q') ?? ''), 200, (rows) => rows.map(fileDto)));
  r.add('GET', '/api/v1/favorites', A, async (ctx) => sendResult(ctx.res, await files.listFavorites(ctx.app.deps, me(ctx).id), 200, (rows) => rows.map(fileDto)));
  r.add('PUT', '/api/v1/files/:id/favorite', A, async (ctx) => {
    const body = await readJson(ctx.req);
    sendResult(ctx.res, await files.setFavorite(ctx.app.deps, me(ctx).id, ctx.params.id as string, body.enabled === true), 204);
  });
  r.add('GET', '/api/v1/recent', A, async (ctx) => sendResult(ctx.res, await files.listRecent(ctx.app.deps, me(ctx).id), 200, (rows) => rows.map(fileDto)));
  r.add('POST', '/api/v1/files/:id/copy', A, async (ctx) => {
    const body = await readJson(ctx.req);
    sendResult(ctx.res, await files.copyFile(ctx.app.deps, me(ctx).id, ctx.params.id as string, str(body.targetFolderId) ?? null), 201);
  });
  r.add('PATCH', '/api/v1/files/:id', A, async (ctx) => {
    const body = await readJson(ctx.req);
    const fileId = ctx.params.id as string;
    if (typeof body.folderId === 'string') {
      const moved = await files.moveFile(ctx.app.deps, me(ctx).id, fileId, body.folderId);
      if (!moved.ok) return sendResult(ctx.res, moved);
    }
    if (typeof body.name === 'string') {
      const renamed = await files.renameFile(ctx.app.deps, me(ctx).id, fileId, body.name);
      if (!renamed.ok) return sendResult(ctx.res, renamed);
    }
    sendNoContent(ctx.res);
  });
  r.add('DELETE', '/api/v1/files/:id', A, async (ctx) => sendResult(ctx.res, await files.trashFile(ctx.app.deps, me(ctx).id, ctx.params.id as string), 204));

  // ------------------------------------------------------------ versions and download
  r.add('GET', '/api/v1/files/:id/versions', A, async (ctx) => {
    const fileId = ctx.params.id as string;
    const file = await ctx.app.deps.repo.getFile(fileId);
    sendResult(ctx.res, await files.listVersions(ctx.app.deps, me(ctx).id, fileId), 200, (rows) => rows.map((v) => versionDto(v, file?.currentVersionId ?? null)));
  });
  r.add('POST', '/api/v1/files/:id/versions/purge-batch', A, async (ctx) => {
    const body = await readJson(ctx.req);
    const ids = Array.isArray(body.versionIds) ? body.versionIds.filter((id): id is string => typeof id === 'string') : [];
    sendResult(ctx.res, await files.purgeVersionBatch(ctx.app.deps, me(ctx).id, ctx.params.id as string, ids, str(body.reason) ?? ''));
  });
  r.add('POST', '/api/v1/files/:id/versions/:versionId/restore', A, async (ctx) =>
    sendResult(ctx.res, await files.restoreVersion(ctx.app.deps, me(ctx).id, ctx.params.id as string, ctx.params.versionId as string), 201),
  );
  r.add('POST', '/api/v1/versions/:versionId/download-url', A, async (ctx) => {
    const result = await issueDownload(ctx.app.deps, me(ctx).id, ctx.params.versionId as string);
    sendResult(ctx.res, result, 200, (v) => ({ url: `/files-download/${v.token}`, expiresInSeconds: 60 }));
  });
  r.add('POST', '/api/v1/versions/:versionId/preview-url', A, async (ctx) => {
    const result = await issueDownload(ctx.app.deps, me(ctx).id, ctx.params.versionId as string);
    sendResult(ctx.res, result, 200, (v) => ({ url: `/files-preview/${v.token}`, expiresInSeconds: 60 }));
  });

  r.add('GET', '/api/v1/shared-folders', A, async (ctx) => sendResult(ctx.res, await files.listSharedFolders(ctx.app.deps, me(ctx).id), 200, (rows) => rows.map(folderDto)));
  r.add('GET', '/api/v1/shared-files', A, async (ctx) => sendResult(ctx.res, await files.listSharedFiles(ctx.app.deps, me(ctx).id), 200, (rows) => rows.map(fileDto)));

  // ------------------------------------------------------------ trash
  r.add('GET', '/api/v1/trash', A, async (ctx) => sendResult(ctx.res, await files.listTrash(ctx.app.deps, me(ctx).id)));
  r.add('POST', '/api/v1/trash/:id/restore', A, async (ctx) => sendResult(ctx.res, await files.restoreFile(ctx.app.deps, me(ctx).id, ctx.params.id as string), 204));
  r.add('POST', '/api/v1/trash/restore-batch', A, async (ctx) => {
    const body = await readJson(ctx.req);
    const ids = Array.isArray(body.fileIds) ? body.fileIds.filter((id): id is string => typeof id === 'string') : [];
    sendResult(ctx.res, await files.restoreTrashBatch(ctx.app.deps, me(ctx).id, ids));
  });
  r.add('POST', '/api/v1/trash/purge-batch', A, async (ctx) => {
    const body = await readJson(ctx.req);
    const ids = Array.isArray(body.fileIds) ? body.fileIds.filter((id): id is string => typeof id === 'string') : [];
    sendResult(ctx.res, await files.purgeTrashBatch(ctx.app.deps, me(ctx).id, ids, str(body.reason) ?? ''));
  });
  r.add('DELETE', '/api/v1/trash/:id', A, async (ctx) => {
    const body = await readJson(ctx.req);
    sendResult(ctx.res, await files.purgeFile(ctx.app.deps, me(ctx).id, ctx.params.id as string, str(body.reason) ?? ''), 204);
  });

  r.add('GET', '/api/v1/folders/:id/shares', A, async (ctx) => sendResult(ctx.res, await files.listFolderShares(ctx.app.deps, me(ctx).id, ctx.params.id as string), 200, (rows) => rows.map(shareDto)));
  r.add('POST', '/api/v1/folders/:id/shares', A, async (ctx) => {
    const body = await readJson(ctx.req);
    const expires = body.expiresAt === null || body.expiresAt === undefined ? null : Number(body.expiresAt);
    sendResult(ctx.res, await files.createFolderShare(ctx.app.deps, me(ctx).id, { folderId: ctx.params.id as string, targetUserId: str(body.targetUserId) ?? '', permissions: Array.isArray(body.permissions) ? body.permissions.filter((p): p is string => typeof p === 'string') : [], expiresAt: expires !== null && Number.isFinite(expires) ? expires : null }), 201);
  });

  // ------------------------------------------------------------ shares
  r.add('POST', '/api/v1/files/:id/access-requests', A, async (ctx) => {
    const body = await readJson(ctx.req);
    const permissions = Array.isArray(body.permissions) ? body.permissions.filter((p): p is string => typeof p === 'string') : ['VIEW'];
    sendResult(ctx.res, await files.requestFileAccess(ctx.app.deps, me(ctx).id, ctx.params.id as string, permissions, str(body.reason) ?? ''), 201);
  });
  r.add('GET', '/api/v1/access-requests', A, async (ctx) =>
    sendResult(ctx.res, await files.listFileAccessRequests(ctx.app.deps, me(ctx).id)),
  );
  r.add('POST', '/api/v1/access-requests/:id/decision', A, async (ctx) => {
    const body = await readJson(ctx.req);
    sendResult(ctx.res, await files.decideFileAccessRequest(ctx.app.deps, me(ctx).id, ctx.params.id as string, body.approved === true), 204);
  });

  r.add('GET', '/api/v1/files/:id/shares', A, async (ctx) => sendResult(ctx.res, await files.listShares(ctx.app.deps, me(ctx).id, ctx.params.id as string), 200, (rows) => rows.map(shareDto)));
  r.add('POST', '/api/v1/files/:id/shares', A, async (ctx) => {
    const body = await readJson(ctx.req);
    const expires = body.expiresAt === null || body.expiresAt === undefined ? null : Number(body.expiresAt);
    sendResult(
      ctx.res,
      await files.createShare(ctx.app.deps, me(ctx).id, {
        fileId: ctx.params.id as string,
        targetUserId: str(body.targetUserId) ?? '',
        permissions: Array.isArray(body.permissions) ? body.permissions.filter((p): p is string => typeof p === 'string') : [],
        expiresAt: expires !== null && Number.isFinite(expires) ? expires : null,
      }),
      201,
    );
  });
  r.add('DELETE', '/api/v1/shares/:id', A, async (ctx) => sendResult(ctx.res, await files.revokeShare(ctx.app.deps, me(ctx).id, ctx.params.id as string), 204));
  r.add('GET', '/api/v1/files/:id/public-links', A, async (ctx) =>
    sendResult(ctx.res, await files.listPublicShareLinks(ctx.app.deps, me(ctx).id, ctx.params.id as string)),
  );
  r.add('POST', '/api/v1/files/:id/public-links', A, async (ctx) => {
    const body = await readJson(ctx.req);
    sendResult(ctx.res, await files.createPublicShareLink(ctx.app.deps, me(ctx).id, ctx.params.id as string, Number(body.expiresAt), str(body.password) ?? ''), 201);
  });
  r.add('DELETE', '/api/v1/public-links/:id', A, async (ctx) =>
    sendResult(ctx.res, await files.revokePublicShareLink(ctx.app.deps, me(ctx).id, ctx.params.id as string), 204),
  );

  // ------------------------------------------------------------ upload status (the tus endpoints are in tus.ts)
  r.add('GET', '/api/v1/uploads', A, async (ctx) =>
    sendResult(ctx.res, await files.listMyUploads(ctx.app.deps, me(ctx).id), 200, (rows) =>
      rows.map((s) => ({ sessionId: s.id, fileName: s.originalName, offset: s.offset, size: s.expectedSize, state: s.state, expiresAt: s.expiresAt })),
    ),
  );
  r.add('GET', '/api/v1/uploads/:id', A, async (ctx) => sendResult(ctx.res, await files.uploadStatus(ctx.app.deps, me(ctx).id, ctx.params.id as string)));

  // ------------------------------------------------------------ governance and retention
  r.add('POST', '/api/v1/files/:id/legal-hold', A, async (ctx) => {
    const body = await readJson(ctx.req);
    sendResult(ctx.res, await files.setLegalHold(ctx.app.deps, me(ctx).id, ctx.params.id as string, true, str(body.reason) ?? ''), 204);
  });
  r.add('DELETE', '/api/v1/files/:id/legal-hold', A, async (ctx) => {
    const body = await readJson(ctx.req);
    sendResult(ctx.res, await files.setLegalHold(ctx.app.deps, me(ctx).id, ctx.params.id as string, false, str(body.reason) ?? ''), 204);
  });
  r.add('PATCH', '/api/v1/versions/:versionId/immutability', A, async (ctx) => {
    const body = await readJson(ctx.req);
    const until = body.until === null ? null : Number(body.until);
    sendResult(ctx.res, await files.setVersionImmutability(ctx.app.deps, me(ctx).id, ctx.params.versionId as string, until, str(body.reason) ?? ''), 204);
  });
  r.add('PATCH', '/api/v1/files/:id/retention-policy', A, async (ctx) => {
    const body = await readJson(ctx.req);
    const policyId = body.policyId === null ? null : str(body.policyId) ?? '';
    sendResult(ctx.res, await files.setRetentionPolicy(ctx.app.deps, me(ctx).id, ctx.params.id as string, policyId), 204);
  });
  r.add('GET', '/api/v1/retention-policies', A, async (ctx) =>
    sendResult(ctx.res, await files.listRetentionPolicies(ctx.app.deps, me(ctx).id)));
  r.add('PUT', '/api/v1/retention-policies', A, async (ctx) => {
    const body = await readJson(ctx.req);
    const p = {
      name: str(body.name) ?? '',
      trashDays: Number(body.trashDays),
      oldVersionDays: Number(body.oldVersionDays),
      minVersionsKept: Number(body.minVersionsKept),
      permanentDeleteAdminOnly: body.permanentDeleteAdminOnly === true,
      isDefault: body.isDefault === true,
      ...(str(body.id) ? { id: str(body.id) } : {}),
    };
    sendResult(ctx.res, await files.saveRetentionPolicy(ctx.app.deps, me(ctx).id, p), 204);
  });
  r.add('POST', '/api/v1/trash/:id/purge', A, async (ctx) => {
    const body = await readJson(ctx.req);
    sendResult(ctx.res, await files.purgeFile(ctx.app.deps, me(ctx).id, ctx.params.id as string, str(body.reason) ?? ''), 204);
  });

  // ------------------------------------------------------------ scoped management reports and exports
  r.add('GET', '/api/v1/admin/reports', A, async (ctx) => {
    const actor=me(ctx);if(actor.role==='user')return sendError(ctx.res,403,'forbidden');
    const now=ctx.app.deps.now();const parse=(v:string|null,fallback:number)=>{if(!v)return fallback;const n=Date.parse(v);return Number.isFinite(n)?n:fallback;};
    const from=parse(ctx.url.searchParams.get('from'),now-30*86_400_000);const to=Math.min(parse(ctx.url.searchParams.get('to'),now),now);
    if(from>to||to-from>366*86_400_000||to>now+60_000)return sendError(ctx.res,400,'invalid_report_range');
    const orgUnitId=ctx.url.searchParams.get('orgUnitId')??undefined;
    const report=await ctx.app.deps.repo.getDocumentReport(await files.scopeOwnerIds(ctx.app.deps,actor),{from,to,orgUnitId},now);
    sendJson(ctx.res,200,report);
  });
  r.add('GET', '/api/v1/admin/reports/export', A, async (ctx) => {
    const actor=me(ctx);if(actor.role==='user')return sendError(ctx.res,403,'forbidden');
    const now=ctx.app.deps.now();const parse=(v:string|null,fallback:number)=>{if(!v)return fallback;const n=Date.parse(v);return Number.isFinite(n)?n:fallback;};
    const from=parse(ctx.url.searchParams.get('from'),now-30*86_400_000);const to=Math.min(parse(ctx.url.searchParams.get('to'),now),now);
    if(from>to||to-from>366*86_400_000||to>now+60_000)return sendError(ctx.res,400,'invalid_report_range');
    const report=await ctx.app.deps.repo.getDocumentReport(await files.scopeOwnerIds(ctx.app.deps,actor),{from,to,orgUnitId:ctx.url.searchParams.get('orgUnitId')??undefined},now);
    const format=ctx.url.searchParams.get('format')??'xls';
    const esc=(v:unknown)=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[ch]??ch));
    const rows=[['شاخص','مقدار'],...Object.entries(report.totals).map(([k,v])=>[k,v]),['تاریخ شروع',new Date(from).toISOString()],['تاریخ پایان',new Date(to).toISOString()]];
    if(format==='xls'){
      const sheet=(name:string,data:unknown[][])=>`<Worksheet ss:Name="${esc(name)}"><Table>${data.map(row=>'<Row>'+row.map(cell=>`<Cell><Data ss:Type="${typeof cell==='number'?'Number':'String'}">${esc(cell)}</Data></Cell>`).join('')+'</Row>').join('')}</Table></Worksheet>`;
      const xml=`<?xml version="1.0" encoding="UTF-8"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">${sheet('خلاصه',rows)}${sheet('انواع سند',[['نوع','تعداد'],...report.byType.map(x=>[x.label,x.count])])}${sheet('واحدها',[['واحد','تعداد'],...report.byOrgUnit.map(x=>[x.label,x.count])])}${sheet('فعالیت روزانه',[['روز','آپلود','دانلود','اشتراک','رویداد'],...report.activity.map(x=>[x.day,x.uploads,x.downloads,x.shares,x.events])])}</Workbook>`;
      await ctx.app.deps.repo.audit({at:now,actorId:actor.id,action:'report.export.xls',resourceType:'report',outcome:'success'});
      ctx.res.writeHead(200,{'Content-Type':'application/vnd.ms-excel; charset=utf-8','Content-Disposition':'attachment; filename="document-report.xls"','Cache-Control':'no-store'});
      ctx.res.end('\uFEFF'+xml);return;
    }
    if(format==='pdf'){
      if(!ctx.app.config.officeRendererUrl)return sendError(ctx.res,503,'pdf_export_unavailable');
      const html=`<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><style>body{font-family:Arial,sans-serif;padding:28px;color:#172033}h1{font-size:22px}table{border-collapse:collapse;width:100%;margin:14px 0}td,th{border:1px solid #ccd2dc;padding:8px;text-align:right}th{background:#eef1f6}.muted{color:#667085}</style><h1>گزارش مدیریتی اسناد</h1><p class="muted">از ${new Date(from).toLocaleDateString('fa-IR')} تا ${new Date(to).toLocaleDateString('fa-IR')}</p><table><tr><th>شاخص</th><th>مقدار</th></tr>${Object.entries(report.totals).map(([k,v])=>`<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table><h2>بر اساس نوع سند</h2><table><tr><th>نوع</th><th>تعداد</th></tr>${report.byType.map(x=>`<tr><td>${esc(x.label)}</td><td>${x.count}</td></tr>`).join('')}</table><h2>بر اساس واحد سازمانی</h2><table><tr><th>واحد</th><th>تعداد</th></tr>${report.byOrgUnit.map(x=>`<tr><td>${esc(x.label)}</td><td>${x.count}</td></tr>`).join('')}</table><h2>فعالیت روزانه</h2><table><tr><th>روز</th><th>آپلود</th><th>دانلود</th><th>اشتراک</th><th>رویداد</th></tr>${report.activity.map(x=>`<tr><td>${esc(x.day)}</td><td>${x.uploads}</td><td>${x.downloads}</td><td>${x.shares}</td><td>${x.events}</td></tr>`).join('')}</table></html>`;
      const form=new FormData();form.append('files',new Blob([html],{type:'text/html'}),'index.html');
      const response=await fetch(new URL('/forms/chromium/convert/html',ctx.app.config.officeRendererUrl),{method:'POST',body:form,redirect:'error',signal:AbortSignal.timeout(30_000)});
      if(!response.ok)return sendError(ctx.res,503,'pdf_export_failed');
      const pdf=Buffer.from(await response.arrayBuffer());if(pdf.length<5||pdf.subarray(0,5).toString('ascii')!=='%PDF-')return sendError(ctx.res,503,'pdf_export_failed');
      await ctx.app.deps.repo.audit({at:now,actorId:actor.id,action:'report.export.pdf',resourceType:'report',outcome:'success'});
      ctx.res.writeHead(200,{'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="document-report.pdf"','Cache-Control':'no-store'});
      ctx.res.end(pdf);return;
    }
    return sendError(ctx.res,400,'unsupported_report_format');
  });

  // ------------------------------------------------------------ executive reporting (global aggregates are super-admin only)
  r.add('GET', '/api/v1/admin/reports/overview', A, async (ctx) => {
    if (me(ctx).role !== 'super_admin') return sendError(ctx.res, 403, 'forbidden');
    const m = await ctx.app.deps.repo.metrics();
    sendJson(ctx.res, 200, {
      generatedAt: ctx.app.deps.now(),
      activeUsers: m.activeUsers,
      activeFiles: m.activeFiles,
      usedBytes: m.usedBytes.toString(),
      openUploads: m.openUploads,
      queuedScanJobs: m.queuedScanJobs,
      quarantinedVersions: m.quarantinedVersions,
      rejectedVersions: m.rejectedVersions,
      failedVersions: m.failedVersions,
    });
  });

  // ------------------------------------------------------------ advanced document search and saved searches
  r.add('GET', '/api/v1/search/documents', A, async (ctx) => {
    const actor=me(ctx);const q=ctx.url.searchParams.get('q')??'';
    if(q.trim().length<2)return sendError(ctx.res,400,'query_too_short');
    const parseDate=(v:string|null)=>{if(!v)return undefined;const n=Date.parse(v);return Number.isFinite(n)?n:undefined;};
    const from=parseDate(ctx.url.searchParams.get('from'));const to=parseDate(ctx.url.searchParams.get('to'));
    if(from!==undefined&&to!==undefined&&from>to)return sendError(ctx.res,400,'invalid_date_range');
    const metadataKey=ctx.url.searchParams.get('metadataKey')??undefined;const metadataValue=ctx.url.searchParams.get('metadataValue')??undefined;
    if((metadataKey&&!/^[a-z][a-z0-9_]{1,62}$/.test(metadataKey))||(metadataValue!==undefined&&metadataValue.length>500)||(metadataKey&&!metadataValue))return sendError(ctx.res,400,'invalid_metadata_filter');
    const filters={typeId:ctx.url.searchParams.get('typeId')??undefined,status:ctx.url.searchParams.get('status')??undefined,
      tagId:ctx.url.searchParams.get('tagId')??undefined,ownerId:ctx.url.searchParams.get('ownerId')??undefined,
      orgUnitId:ctx.url.searchParams.get('orgUnitId')??undefined,from,to,metadataKey,metadataValue};
    const baseOwners=await files.scopeOwnerIds(ctx.app.deps,actor);const sharedOwners=await ctx.app.deps.repo.listSharedFiles(actor.id);const searchOwners=baseOwners===null?null:[...new Set([...baseOwners,...sharedOwners.map(x=>x.ownerId)])];
    const rows=await ctx.app.deps.repo.searchDocuments(searchOwners,q,filters,Math.max(1,Math.min(100,Number(ctx.url.searchParams.get('limit')??50)||50)));
    const visible=[];
    for(const row of rows){const access=await documentFileAccess(ctx,row.file.id,'VIEW');if(access)visible.push({...row,file:fileDto(row.file)});}
    sendJson(ctx.res,200,visible);
  });
  r.add('GET', '/api/v1/saved-searches', A, async (ctx) => sendJson(ctx.res,200,await ctx.app.deps.repo.listSavedSearches(me(ctx).id,me(ctx).orgUnitId??null)));
  r.add('POST', '/api/v1/saved-searches', A, async (ctx) => {
    const actor=me(ctx);const body=await readJson(ctx.req);const name=(str(body.name)??'').trim();
    if(name.length<1||name.length>120||!body.querySpec||typeof body.querySpec!=='object'||Array.isArray(body.querySpec))return sendError(ctx.res,400,'invalid_saved_search');
    const spec=body.querySpec as Record<string,unknown>;
    const allowed=['q','typeId','status','tagId','ownerId','orgUnitId','from','to','metadataKey','metadataValue'];if(Object.keys(spec).some(k=>!allowed.includes(k)))return sendError(ctx.res,400,'invalid_saved_search_filter');
    const shared=body.isShared===true;if(shared&&actor.role==='user')return sendError(ctx.res,403,'forbidden');
    const now=ctx.app.deps.now();const record={id:ctx.app.deps.newId(),ownerId:actor.id,orgUnitId:actor.orgUnitId??null,name,querySpec:spec,isShared:shared,createdAt:now,updatedAt:now};
    await ctx.app.deps.repo.saveSearch(record);sendJson(ctx.res,201,record);
  });
  r.add('GET', '/api/v1/files/:id/related', A, async (ctx) => {
    const access=await documentFileAccess(ctx,ctx.params.id as string,'VIEW');if(!access)return sendError(ctx.res,404,'file_not_found');
    const actor=me(ctx);const detail=await ctx.app.deps.repo.listFileDocumentDetails(access.file.id);const tags=await ctx.app.deps.repo.listFileDocumentTags(access.file.id);
    const baseOwners=await files.scopeOwnerIds(ctx.app.deps,actor);const sharedOwners=await ctx.app.deps.repo.listSharedFiles(actor.id);const ownerIds=baseOwners===null?null:[...new Set([...baseOwners,...sharedOwners.map(x=>x.ownerId)])];const found=new Map<string,{file:unknown;reason:string}>();
    if(detail?.documentTypeId){const rows=await ctx.app.deps.repo.searchDocuments(ownerIds,'',{typeId:detail.documentTypeId},30);for(const x of rows)if(x.file.id!==access.file.id)found.set(x.file.id,{file:fileDto(x.file),reason:'same_document_type'});}
    for(const tag of tags){const rows=await ctx.app.deps.repo.searchDocuments(ownerIds,'',{tagId:tag.id},20);for(const x of rows)if(x.file.id!==access.file.id&&!found.has(x.file.id))found.set(x.file.id,{file:fileDto(x.file),reason:'shared_tag'});}
    const visible=[];for(const x of found.values()){const file=(x.file as {id:string});if(await documentFileAccess(ctx,file.id,'VIEW'))visible.push(x);if(visible.length>=20)break;}
    sendJson(ctx.res,200,visible);
  });

  // ------------------------------------------------------------ document management catalog and workflow
  r.add('GET', '/api/v1/document-types', A, async (ctx) => {
    const actor=me(ctx);
    sendJson(ctx.res,200,await ctx.app.deps.repo.listDocumentTypes(actor.role==='super_admin'?null:(actor.orgUnitId??null)));
  });
  r.add('POST', '/api/v1/document-types', A, async (ctx) => {
    const actor=me(ctx);if(actor.role==='user')return sendError(ctx.res,403,'forbidden');
    const body=await readJson(ctx.req);const code=(str(body.code)??'').trim().toLowerCase();const name=(str(body.name)??'').trim();
    if(!/^[a-z0-9][a-z0-9_-]{1,39}$/.test(code)||name.length<2||name.length>120)return sendError(ctx.res,400,'invalid_document_type');
    const orgUnitId=actor.role==='super_admin'?(body.orgUnitId===null?null:(str(body.orgUnitId)??actor.orgUnitId??null)):(actor.orgUnitId??null);
    const record={id:ctx.app.deps.newId(),orgUnitId,code,name,description:str(body.description)??null,numberingPrefix:(str(body.numberingPrefix)??'').slice(0,24),
      numberingNext:1,numberingWidth:Math.max(1,Math.min(18,Number(body.numberingWidth)||6)),requiresReview:body.requiresReview===true,
      defaultValidityDays:body.defaultValidityDays==null?null:Math.max(1,Math.min(36500,Number(body.defaultValidityDays)||0)),isActive:true,createdBy:actor.id};
    await ctx.app.deps.repo.saveDocumentType(record);
    await ctx.app.deps.repo.audit({at:ctx.app.deps.now(),actorId:actor.id,action:'document_type_saved',resourceType:'document_type',resourceId:record.id,outcome:'success'});
    sendJson(ctx.res,201,record);
  });
  r.add('PATCH', '/api/v1/document-types/:id', A, async (ctx) => {
    const actor=me(ctx);if(actor.role==='user')return sendError(ctx.res,403,'forbidden');
    const types=await ctx.app.deps.repo.listDocumentTypes(actor.role==='super_admin'?null:(actor.orgUnitId??null));
    const current=types.find(x=>x.id===ctx.params.id);if(!current)return sendError(ctx.res,404,'document_type_not_found');
    const body=await readJson(ctx.req);const name=(str(body.name)??current.name).trim();const prefix=(str(body.numberingPrefix)??current.numberingPrefix).trim();
    const width=body.numberingWidth===undefined?current.numberingWidth:Number(body.numberingWidth);
    const validity=body.defaultValidityDays===undefined?current.defaultValidityDays:body.defaultValidityDays===null?null:Number(body.defaultValidityDays);
    if(name.length<2||name.length>120||prefix.length>24||!Number.isInteger(width)||width<1||width>18||(validity!==null&&(!Number.isInteger(validity)||validity<1||validity>36500)))return sendError(ctx.res,400,'invalid_document_type');
    const record={...current,name,description:body.description===undefined?current.description:(str(body.description)??null),numberingPrefix:prefix,numberingWidth:width,
      requiresReview:body.requiresReview===undefined?current.requiresReview:body.requiresReview===true,defaultValidityDays:validity,isActive:body.isActive===undefined?current.isActive:body.isActive===true};
    await ctx.app.deps.repo.saveDocumentType(record);
    await ctx.app.deps.repo.audit({at:ctx.app.deps.now(),actorId:actor.id,action:'document_type_updated',resourceType:'document_type',resourceId:record.id,outcome:'success'});
    sendJson(ctx.res,200,record);
  });
  r.add('GET', '/api/v1/document-types/:id/metadata-definitions', A, async (ctx) => {
    const type=(await ctx.app.deps.repo.listDocumentTypes(me(ctx).role==='super_admin'?null:(me(ctx).orgUnitId??null))).find(x=>x.id===ctx.params.id);
    if(!type)return sendError(ctx.res,404,'document_type_not_found');
    sendJson(ctx.res,200,await ctx.app.deps.repo.listDocumentMetadataDefinitions(type.id));
  });
  r.add('PUT', '/api/v1/document-types/:id/metadata-definitions', A, async (ctx) => {
    const actor=me(ctx);if(actor.role==='user')return sendError(ctx.res,403,'forbidden');
    const type=(await ctx.app.deps.repo.listDocumentTypes(actor.role==='super_admin'?null:(actor.orgUnitId??null))).find(x=>x.id===ctx.params.id);
    if(!type)return sendError(ctx.res,404,'document_type_not_found');
    const body=await readJson(ctx.req);const fieldKey=(str(body.fieldKey)??'').trim();const label=(str(body.label)??'').trim();
    const valueType=str(body.valueType);const allowed=['text','number','date','boolean','select','multi_select'];
    if(!/^[a-z][a-z0-9_]{1,62}$/.test(fieldKey)||label.length<1||label.length>120||!allowed.includes(valueType??''))return sendError(ctx.res,400,'invalid_metadata_definition');
    const options=Array.isArray(body.options)?body.options.filter((x):x is string=>typeof x==='string').slice(0,100):[];
    if((valueType==='select'||valueType==='multi_select')&&!options.length)return sendError(ctx.res,400,'metadata_options_required');
    const d={id:ctx.app.deps.newId(),documentTypeId:type.id,fieldKey,label,valueType:valueType as 'text'|'number'|'date'|'boolean'|'select'|'multi_select',
      isRequired:body.isRequired===true,isSearchable:body.isSearchable!==false,options,sortOrder:Math.max(0,Math.min(10000,Number(body.sortOrder)||0))};
    await ctx.app.deps.repo.saveDocumentMetadataDefinition(d);await ctx.app.deps.repo.audit({at:ctx.app.deps.now(),actorId:actor.id,action:'document_metadata_definition_saved',resourceType:'document_type',resourceId:type.id,outcome:'success'});sendJson(ctx.res,200,d);
  });
  r.add('GET', '/api/v1/document-tags', A, async (ctx) => sendJson(ctx.res,200,await ctx.app.deps.repo.listDocumentTags(me(ctx).role==='super_admin'?null:(me(ctx).orgUnitId??null))));
  r.add('POST', '/api/v1/document-tags', A, async (ctx) => {
    const actor=me(ctx);if(actor.role==='user')return sendError(ctx.res,403,'forbidden');
    const body=await readJson(ctx.req);const name=(str(body.name)??'').trim();if(name.length<1||name.length>80)return sendError(ctx.res,400,'invalid_tag');
    const tag={id:ctx.app.deps.newId(),orgUnitId:actor.orgUnitId??null,name,normalizedName:name.normalize('NFKC').toLocaleLowerCase(),color:(str(body.color)??'slate').slice(0,24),createdBy:actor.id};
    await ctx.app.deps.repo.saveDocumentTag(tag);await ctx.app.deps.repo.audit({at:ctx.app.deps.now(),actorId:actor.id,action:'document_tag_saved',resourceType:'document_tag',resourceId:tag.id,outcome:'success'});sendJson(ctx.res,201,tag);
  });
  r.add('PUT', '/api/v1/document-tags/:id', A, async (ctx) => {
    const actor=me(ctx);if(actor.role==='user')return sendError(ctx.res,403,'forbidden');
    const tags=await ctx.app.deps.repo.listDocumentTags(actor.role==='super_admin'?null:(actor.orgUnitId??null));
    const current=tags.find(x=>x.id===ctx.params.id);if(!current)return sendError(ctx.res,404,'document_tag_not_found');
    const body=await readJson(ctx.req);const name=(str(body.name)??'').trim();if(name.length<1||name.length>80)return sendError(ctx.res,400,'invalid_tag');
    const tag={...current,name,normalizedName:name.normalize('NFKC').toLocaleLowerCase(),color:(str(body.color)??current.color).slice(0,24)};
    await ctx.app.deps.repo.saveDocumentTag(tag);await ctx.app.deps.repo.audit({at:ctx.app.deps.now(),actorId:actor.id,action:'document_tag_updated',resourceType:'document_tag',resourceId:tag.id,outcome:'success'});
    sendJson(ctx.res,200,tag);
  });
  r.add('GET', '/api/v1/files/:id/document', A, async (ctx) => {
    const access=await documentFileAccess(ctx,ctx.params.id as string,'VIEW');if(!access)return sendError(ctx.res,404,'file_not_found');
    const [details,tags,comments,aiSuggestion]=await Promise.all([ctx.app.deps.repo.listFileDocumentDetails(access.file.id),ctx.app.deps.repo.listFileDocumentTags(access.file.id),ctx.app.deps.repo.listDocumentComments(access.file.id),ctx.app.deps.repo.getDocumentAISuggestion(access.file.id)]);
    sendJson(ctx.res,200,{details:details??null,tags,comments,aiSuggestion:me(ctx).role==='user'?null:(aiSuggestion??null)});
  });
  r.add('PUT', '/api/v1/files/:id/document', A, async (ctx) => {
    const access=await documentFileAccess(ctx,ctx.params.id as string,'EDIT_METADATA');if(!access)return sendError(ctx.res,404,'file_not_found');
    const body=await readJson(ctx.req);const actor=me(ctx);const typeId=body.documentTypeId===null?null:str(body.documentTypeId)??null;
    const types=await ctx.app.deps.repo.listDocumentTypes(access.owner.orgUnitId??null);
    const type=typeId?types.find(x=>x.id===typeId):null;if(typeId&&!type)return sendError(ctx.res,400,'invalid_document_type');
    const metadata=body.metadata&&typeof body.metadata==='object'&&!Array.isArray(body.metadata)?body.metadata as Record<string,unknown>:{};
    if(type){
      const defs=await ctx.app.deps.repo.listDocumentMetadataDefinitions(type.id);
      if(Object.keys(metadata).some(key=>!defs.some(d=>d.fieldKey===key)))return sendError(ctx.res,400,'unknown_metadata_field');
      for(const d of defs){const v=metadata[d.fieldKey];if(d.isRequired&&(v===undefined||v===null||v===''))return sendError(ctx.res,400,'required_metadata_missing');
        if(d.valueType==='text'&&typeof v==='string'&&v.length>10000)return sendError(ctx.res,400,'metadata_value_too_long');
        if(v===undefined||v===null)continue;
        const valid=d.valueType==='text'?typeof v==='string':d.valueType==='number'?typeof v==='number'&&Number.isFinite(v):d.valueType==='boolean'?typeof v==='boolean':
          d.valueType==='date'?typeof v==='string'&&!Number.isNaN(Date.parse(v)):d.valueType==='select'?typeof v==='string'&&d.options.includes(v):
          Array.isArray(v)&&v.every(x=>typeof x==='string'&&d.options.includes(x));
        if(!valid)return sendError(ctx.res,400,'invalid_metadata_value');
      }
    }
    const current=await ctx.app.deps.repo.listFileDocumentDetails(access.file.id);
    const defaultValidity=type?.defaultValidityDays?ctx.app.deps.now()+type.defaultValidityDays*86_400_000:null;
    if(current?.documentNumber&&typeId!==current.documentTypeId)return sendError(ctx.res,409,'document_type_locked_after_numbering');
    const validUntil=body.validUntil===null?null:body.validUntil===undefined?(current?.validUntil??(typeId!==current?.documentTypeId?defaultValidity:null)):Date.parse(String(body.validUntil));
    if(validUntil!==null&&(!Number.isFinite(validUntil)||validUntil<=ctx.app.deps.now()))return sendError(ctx.res,400,'invalid_valid_until');
    const status=body.documentStatus===undefined?(current?.documentStatus??'draft'):(str(body.documentStatus)??'');
    if(!['draft','approved','archived','in_review'].includes(status)||status==='in_review'&&current?.documentStatus!=='in_review')return sendError(ctx.res,400,'invalid_document_status');
    if(current?.documentStatus==='in_review'&&body.documentStatus!==undefined&&status!=='in_review')return sendError(ctx.res,409,'review_must_be_completed_or_cancelled');
    if(status==='approved'&&type?.requiresReview)return sendError(ctx.res,409,'approval_requires_review_workflow');
    await ctx.app.deps.repo.setFileDocumentDetails(access.file.id,typeId,current?.documentNumber??null,status,validUntil,metadata);
    await ctx.app.deps.repo.audit({at:ctx.app.deps.now(),actorId:actor.id,action:'document_metadata_updated',resourceType:'file',resourceId:access.file.id,outcome:'success'});
    sendJson(ctx.res,200,await ctx.app.deps.repo.listFileDocumentDetails(access.file.id));
  });
  r.add('POST', '/api/v1/files/:id/document/ai-suggestion/apply', A, async (ctx) => {
    const access=await documentFileAccess(ctx,ctx.params.id as string,'EDIT_METADATA');if(!access)return sendError(ctx.res,404,'file_not_found');
    const suggestion=await ctx.app.deps.repo.getDocumentAISuggestion(access.file.id);if(!suggestion||suggestion.versionId!==access.file.currentVersionId)return sendError(ctx.res,404,'ai_suggestion_not_found');
    const current=await ctx.app.deps.repo.listFileDocumentDetails(access.file.id);
    if(current?.documentNumber&&current.documentTypeId!==suggestion.suggestedTypeId)return sendError(ctx.res,409,'document_type_locked_after_numbering');
    if(current?.documentStatus==='in_review'||current?.documentStatus==='archived'||current?.documentStatus==='expired')return sendError(ctx.res,409,'document_lifecycle_locked');
    const type=(await ctx.app.deps.repo.listDocumentTypes(access.owner.orgUnitId??null)).find(x=>x.id===suggestion.suggestedTypeId);
    if(!type)return sendError(ctx.res,409,'suggested_type_unavailable');
    const validUntil=current?.validUntil??(type.defaultValidityDays?ctx.app.deps.now()+type.defaultValidityDays*86_400_000:null);
    const definitions=await ctx.app.deps.repo.listDocumentMetadataDefinitions(type.id);const metadata=Object.fromEntries(Object.entries(current?.metadata??{}).filter(([key])=>definitions.some(d=>d.fieldKey===key)));
    await ctx.app.deps.repo.setFileDocumentDetails(access.file.id,type.id,current?.documentNumber??null,type.requiresReview?'draft':(current?.documentStatus??'draft'),validUntil,metadata);
    await ctx.app.deps.repo.audit({at:ctx.app.deps.now(),actorId:me(ctx).id,action:'document_ai_suggestion_accepted',resourceType:'file',resourceId:access.file.id,outcome:'success',metadata:{suggestedTypeId:type.id,confidence:suggestion.confidence}});
    sendJson(ctx.res,200,{applied:true,documentTypeId:type.id});
  });
  r.add('POST', '/api/v1/files/:id/document/number', A, async (ctx) => {
    const access=await documentFileAccess(ctx,ctx.params.id as string,'EDIT_METADATA');if(!access)return sendError(ctx.res,404,'file_not_found');
    const body=await readJson(ctx.req);const typeId=str(body.documentTypeId)??'';const types=await ctx.app.deps.repo.listDocumentTypes(access.owner.orgUnitId??null);
    if(!types.some(x=>x.id===typeId))return sendError(ctx.res,400,'invalid_document_type');
    try{const number=await ctx.app.deps.repo.assignDocumentNumber(access.file.id,typeId);
      await ctx.app.deps.repo.audit({at:ctx.app.deps.now(),actorId:me(ctx).id,action:'document_number_assigned',resourceType:'file',resourceId:access.file.id,outcome:'success'});
      return sendJson(ctx.res,200,{documentNumber:number});
    }catch{return sendError(ctx.res,409,'document_number_conflict');}
  });
  r.add('PUT', '/api/v1/files/:id/document/tags', A, async (ctx) => {
    const access=await documentFileAccess(ctx,ctx.params.id as string,'EDIT_METADATA');if(!access)return sendError(ctx.res,404,'file_not_found');
    const body=await readJson(ctx.req);const ids=Array.isArray(body.tagIds)?body.tagIds.filter((x):x is string=>typeof x==='string').slice(0,100):[];
    const allowed=new Set((await ctx.app.deps.repo.listDocumentTags(access.owner.orgUnitId??null)).map(x=>x.id));if(ids.some(id=>!allowed.has(id)))return sendError(ctx.res,400,'invalid_tag');
    await ctx.app.deps.repo.attachFileDocumentTags(access.file.id,ids,me(ctx).id);await ctx.app.deps.repo.audit({at:ctx.app.deps.now(),actorId:me(ctx).id,action:'document_tags_updated',resourceType:'file',resourceId:access.file.id,outcome:'success'});sendJson(ctx.res,200,await ctx.app.deps.repo.listFileDocumentTags(access.file.id));
  });
  r.add('POST', '/api/v1/files/:id/document/comments', A, async (ctx) => {
    const access=await documentFileAccess(ctx,ctx.params.id as string,'VIEW');if(!access)return sendError(ctx.res,404,'file_not_found');
    const body=await readJson(ctx.req);const text=(str(body.body)??'').trim();if(text.length<1||text.length>10000)return sendError(ctx.res,400,'invalid_comment');
    const reviewId=str(body.reviewId)??null;
    if(reviewId){const review=await ctx.app.deps.repo.getDocumentReview(reviewId);if(!review||review.fileId!==access.file.id)return sendError(ctx.res,400,'invalid_review_reference');}
    const comment={id:ctx.app.deps.newId(),fileId:access.file.id,reviewId,authorId:me(ctx).id,body:text,createdAt:ctx.app.deps.now()};
    await ctx.app.deps.repo.addDocumentComment(comment);
    if(reviewId)await ctx.app.deps.repo.appendDocumentWorkflowEvent({id:ctx.app.deps.newId(),reviewId,actorId:me(ctx).id,action:'commented',fromStatus:null,toStatus:null,comment:text,occurredAt:comment.createdAt});
    await ctx.app.deps.repo.audit({at:comment.createdAt,actorId:me(ctx).id,action:'document_comment_added',resourceType:'file',resourceId:access.file.id,outcome:'success'});
    sendJson(ctx.res,201,comment);
  });
  r.add('POST', '/api/v1/files/:id/reviews', A, async (ctx) => {
    const access=await documentFileAccess(ctx,ctx.params.id as string,'EDIT_METADATA');if(!access)return sendError(ctx.res,404,'file_not_found');
    const body=await readJson(ctx.req);const file=access.file;if(!file.currentVersionId)return sendError(ctx.res,409,'file_has_no_version');
    const type=file&&await ctx.app.deps.repo.listFileDocumentDetails(file.id);if(type?.documentStatus==='archived'||type?.documentStatus==='expired')return sendError(ctx.res,409,'document_not_reviewable');
    const typeRecord=type?.documentTypeId?(await ctx.app.deps.repo.listDocumentTypes(access.owner.orgUnitId??null)).find(x=>x.id===type.documentTypeId):undefined;
    if(typeRecord&&!typeRecord.requiresReview)return sendError(ctx.res,409,'review_not_required');
    const raw=Array.isArray(body.steps)?body.steps:[];if(!raw.length||raw.length>10)return sendError(ctx.res,400,'invalid_review_steps');
    const steps=[] as {id:string;reviewId:string;stepNo:number;reviewerId:string;decision:'pending';comment:null;decidedAt:null}[];
    for(let i=0;i<raw.length;i++){const ids=Array.isArray(raw[i])?raw[i]:[raw[i]];if(!ids.length||ids.length>20)return sendError(ctx.res,400,'invalid_review_steps');
      for(const id of ids){if(typeof id!=='string')return sendError(ctx.res,400,'invalid_reviewer');const reviewer=await ctx.app.deps.repo.getUser(id);
        if(!reviewer||reviewer.status!=='active'||(reviewer.orgUnitId!==access.owner.orgUnitId&&reviewer.role!=='super_admin'))return sendError(ctx.res,400,'invalid_reviewer');
        steps.push({id:ctx.app.deps.newId(),reviewId:'',stepNo:i+1,reviewerId:id,decision:'pending',comment:null,decidedAt:null});}}
    const reviewId=ctx.app.deps.newId();for(const s of steps)s.reviewId=reviewId;
    const now=ctx.app.deps.now();const dueAt=body.dueAt?Date.parse(String(body.dueAt)):null;
    if(dueAt!==null&&(!Number.isFinite(dueAt)||dueAt<=now))return sendError(ctx.res,400,'invalid_due_at');
    const review={id:reviewId,fileId:file.id,versionId:file.currentVersionId,requestedBy:me(ctx).id,status:'pending' as const,currentStep:1,submittedAt:now,completedAt:null,dueAt};
    try{await ctx.app.deps.repo.insertDocumentReview(review,steps);}catch{return sendError(ctx.res,409,'review_already_pending');}
    const current=await ctx.app.deps.repo.listFileDocumentDetails(file.id);
    await ctx.app.deps.repo.setFileDocumentDetails(file.id,current?.documentTypeId??null,current?.documentNumber??null,'in_review',current?.validUntil??null,current?.metadata??{});
    await ctx.app.deps.repo.appendDocumentWorkflowEvent({id:ctx.app.deps.newId(),reviewId,actorId:me(ctx).id,action:'submitted',fromStatus:current?.documentStatus??'draft',toStatus:'in_review',comment:str(body.comment)??null,occurredAt:now});
    await ctx.app.deps.repo.audit({at:now,actorId:me(ctx).id,action:'document_review_submitted',resourceType:'file',resourceId:file.id,outcome:'success',metadata:{reviewId,versionId:file.currentVersionId}});
    sendJson(ctx.res,201,{review,steps});
  });
  r.add('GET', '/api/v1/files/:id/reviews', A, async (ctx) => {
    const actor=me(ctx);const access=await documentFileAccess(ctx,ctx.params.id as string,'VIEW');
    const file=access?.file??await ctx.app.deps.repo.getFile(ctx.params.id as string);
    if(!file||file.status!=='active')return sendError(ctx.res,404,'file_not_found');
    if(access)sendJson(ctx.res,200,await ctx.app.deps.repo.listDocumentReviews(file.id,null));
    else {
      const own=await ctx.app.deps.repo.listDocumentReviews(file.id,actor.id);
      if(!own.length)return sendError(ctx.res,404,'file_not_found');
      sendJson(ctx.res,200,own);
    }
  });
  r.add('GET', '/api/v1/reviews/inbox', A, async (ctx) => sendJson(ctx.res,200,await ctx.app.deps.repo.listAssignedDocumentReviews(me(ctx).id)));
  r.add('POST', '/api/v1/reviews/:reviewId/reassign', A, async (ctx) => {
    const actor=me(ctx);if(actor.role==='user')return sendError(ctx.res,403,'forbidden');
    const body=await readJson(ctx.req);const review=await ctx.app.deps.repo.getDocumentReview(ctx.params.reviewId as string);
    if(!review)return sendError(ctx.res,404,'review_not_found');
    const file=await ctx.app.deps.repo.getFile(review.fileId);const owner=file?await ctx.app.deps.repo.getUser(file.ownerId):undefined;
    const reviewerId=str(body.reviewerId)??'';const reviewer=await ctx.app.deps.repo.getUser(reviewerId);
    if(!file||!owner||!reviewer||reviewer.status!=='active')return sendError(ctx.res,400,'invalid_reviewer');
    const scopedOwners=await files.scopeOwnerIds(ctx.app.deps,actor);if(scopedOwners!==null&&!scopedOwners.includes(owner.id))return sendError(ctx.res,404,'review_not_found');
    if(reviewer.orgUnitId!==owner.orgUnitId&&reviewer.role!=='super_admin')return sendError(ctx.res,400,'invalid_reviewer');
    const stepNo=Number(body.stepNo??review.currentStep);if(stepNo!==review.currentStep)return sendError(ctx.res,409,'review_step_not_current');
    const comment=(str(body.comment)??'').trim().slice(0,10000)||null;
    const ok=await ctx.app.deps.repo.reassignDocumentReviewStep(review.id,stepNo,reviewerId,comment);if(!ok)return sendError(ctx.res,409,'review_step_not_reassignable');
    const now=ctx.app.deps.now();
    await ctx.app.deps.repo.appendDocumentWorkflowEvent({id:ctx.app.deps.newId(),reviewId:review.id,actorId:actor.id,action:'reassigned',fromStatus:review.status,toStatus:review.status,comment:comment??('assigned to '+reviewerId),occurredAt:now});
    await ctx.app.deps.repo.audit({at:now,actorId:actor.id,action:'document_review_reassigned',resourceType:'file',resourceId:review.fileId,outcome:'success'});
    sendJson(ctx.res,200,{reassigned:true,reviewId:review.id,stepNo,reviewerId});
  });
  r.add('POST', '/api/v1/reviews/:reviewId/decision', A, async (ctx) => {
    const body=await readJson(ctx.req);const actor=me(ctx);const review=await ctx.app.deps.repo.getDocumentReview(ctx.params.reviewId as string);
    if(!review)return sendError(ctx.res,404,'review_not_found');
    const own=await ctx.app.deps.repo.listDocumentReviews(review.fileId,actor.id);
    const assigned=own.find(x=>x.review.id===review.id&&x.steps.some(s=>s.reviewerId===actor.id&&s.stepNo===review.currentStep&&s.decision==='pending'));
    if(!assigned)return sendError(ctx.res,404,'review_not_found');
    const decision=body.decision;if(decision!=='approved'&&decision!=='rejected')return sendError(ctx.res,400,'invalid_decision');
    const comment=(str(body.comment)??'').trim().slice(0,10000)||null;
    const ok=await ctx.app.deps.repo.decideDocumentReviewStep(review.id,actor.id,decision,comment,ctx.app.deps.now());
    if(!ok)return sendError(ctx.res,403,'reviewer_not_assigned_or_already_decided');
    const after=await ctx.app.deps.repo.getDocumentReview(review.id);const now=ctx.app.deps.now();
    await ctx.app.deps.repo.appendDocumentWorkflowEvent({id:ctx.app.deps.newId(),reviewId:review.id,actorId:actor.id,action:decision,fromStatus:review.status,toStatus:after?.status??review.status,comment,occurredAt:now});
    await ctx.app.deps.repo.audit({at:now,actorId:actor.id,action:'document_review_'+decision,resourceType:'file',resourceId:review.fileId,outcome:'success'});
    sendJson(ctx.res,200,{review:after});
  });
  r.add('GET', '/api/v1/document-expiry', A, async (ctx) => {
    const actor=me(ctx);if(actor.role==='user')return sendError(ctx.res,403,'forbidden');
    const now=ctx.app.deps.now();const days=Math.max(1,Math.min(365,Number(ctx.url.searchParams.get('days')??30)||30));
    sendJson(ctx.res,200,await ctx.app.deps.repo.listDocumentExpiry(await files.scopeOwnerIds(ctx.app.deps,actor),now,now+days*86_400_000,500));
  });

  // ------------------------------------------------------------ audit and quarantine (managers only)
  r.add('GET', '/api/v1/audit', A, async (ctx) => {
    const q = ctx.url.searchParams;
    sendResult(ctx.res, await files.listAudit(ctx.app.deps, me(ctx).id, Number(q.get('limit') ?? 50), q.get('before')));
  });
  r.add('GET', '/api/v1/quarantine', A, async (ctx) => sendResult(ctx.res, await files.listQuarantine(ctx.app.deps, me(ctx).id)));
  r.add('POST', '/api/v1/quarantine/:versionId/purge', A, async (ctx) => {
    const body = await readJson(ctx.req);
    sendResult(ctx.res, await files.purgeQuarantinedVersion(ctx.app.deps, me(ctx).id, ctx.params.versionId as string, str(body.reason) ?? ''), 204);
  });

  void HttpError;
}
