import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { hashToken, isSessionActive } from '../auth/login.ts';
import type { SessionRecord, UserRecord } from '../app/ports.ts';
import type { App } from './context.ts';
import { parseCookies } from './util.ts';

export const SESSION_COOKIE = 'file_session';

// Resolves the cookie to a live session and an active user. Anything else is simply "not logged in".
export async function authenticate(app: App, req: IncomingMessage): Promise<{ user: UserRecord; session: SessionRecord } | null> {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (token === undefined || token.length < 20 || token.length > 200) return null;
  const { repo } = app.deps;
  const now = app.deps.now();
  const session = await repo.getSessionByTokenHash(hashToken(token));
  if (session === undefined || !isSessionActive(session, now, app.config.sessionIdleMs)) return null;
  const user = await repo.getUser(session.userId);
  if (user === undefined || user.status !== 'active' || (user.accountExpiresAt !== null && now >= user.accountExpiresAt)) return null;
  if (now - session.lastSeenAt > 60_000) {
    await repo.touchSession(session.id, now); // sliding idle window, written at most once a minute
    session.lastSeenAt = now;
  }
  return { user, session };
}

function sameValue(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// State-changing requests need the per-session secret in a header (a cross-site form cannot set it) and a matching Origin.
export function csrfOk(app: App, req: IncomingMessage, session: SessionRecord): boolean {
  const header = req.headers['x-csrf-token'];
  if (typeof header !== 'string' || !sameValue(header, session.csrfSecret)) return false;
  const origin = req.headers.origin;
  if (origin !== undefined) {
    const host = req.headers.host ?? '';
    const sameOrigin = origin === `http://${host}` || origin === `https://${host}`;
    if (!sameOrigin && !app.config.allowedOrigins.includes(origin)) return false;
  } else if (req.headers['sec-fetch-site'] === 'cross-site') {
    return false;
  }
  return true;
}
