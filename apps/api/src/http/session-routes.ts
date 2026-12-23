import type { SessionRecord, UserRecord } from '../app/ports.ts';
import type { Ctx } from './context.ts';
import type { Router } from './router.ts';
import { SESSION_COOKIE } from './session.ts';
import { sendError, sendJson, sendNoContent, serializeCookie } from './util.ts';

// Self-service session management: each user sees and closes only their own sessions.
// Tokens and CSRF secrets never leave the server; the response only describes the device.

const me = (ctx: Ctx): UserRecord => ctx.user as UserRecord;
const currentSession = (ctx: Ctx): NonNullable<Ctx['session']> => ctx.session as NonNullable<Ctx['session']>;

export function sessionDto(s: SessionRecord, currentId: string) {
  return {
    id: s.id,
    createdAt: s.createdAt,
    lastSeenAt: s.lastSeenAt,
    expiresAt: s.expiresAt,
    ipAddress: s.ipAddress ?? null,
    deviceLabel: s.deviceLabel ?? null,
    current: s.id === currentId,
  };
}

export function registerSessionRoutes(r: Router): void {
  const SELF = { auth: true, allowPasswordChange: true };

  // List the active sessions of the signed-in user (newest activity first).
  r.add('GET', '/api/v1/sessions', SELF, async (ctx) => {
    const now = ctx.app.deps.now();
    const rows = (await ctx.app.deps.repo.listSessions(me(ctx).id))
      .filter((s) => s.revokedAt === null && s.expiresAt > now)
      .sort((a, b) => b.lastSeenAt - a.lastSeenAt);
    sendJson(ctx.res, 200, rows.map((s) => sessionDto(s, currentSession(ctx).id)));
  });

  // Sign out every other device of the same user; the current session keeps working.
  r.add('POST', '/api/v1/sessions/revoke-others', SELF, async (ctx) => {
    const now = ctx.app.deps.now();
    const keep = currentSession(ctx).id;
    await ctx.app.deps.repo.revokeUserSessions(me(ctx).id, keep, now);
    await ctx.app.deps.repo.audit({ at: now, actorId: me(ctx).id, action: 'session.revoke_others', resourceType: 'user', resourceId: me(ctx).id, outcome: 'success' });
    sendNoContent(ctx.res);
  });

  // Close one of the user's own sessions. Closing the current session also signs the browser out.
  r.add('DELETE', '/api/v1/sessions/:id', SELF, async (ctx) => {
    const id = ctx.params.id as string;
    const target = await ctx.app.deps.repo.getSession(id);
    if (!target || target.userId !== me(ctx).id || target.revokedAt !== null) return sendError(ctx.res, 404, 'not_found');
    const now = ctx.app.deps.now();
    await ctx.app.deps.repo.revokeSession(id, now);
    await ctx.app.deps.repo.audit({ at: now, actorId: me(ctx).id, action: 'session.revoke', resourceType: 'session', resourceId: id, outcome: 'success' });
    if (id === currentSession(ctx).id) {
      return sendNoContent(ctx.res, { 'Set-Cookie': serializeCookie(SESSION_COOKIE, '', { maxAgeSec: 0, secure: ctx.app.config.cookieSecure }) });
    }
    sendNoContent(ctx.res);
  });
}
