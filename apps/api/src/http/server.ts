import http from 'node:http';
import { randomUUID } from 'node:crypto';
import type { App, Ctx } from './context.ts';
import { registerAuditRoutes } from './audit-routes.ts';
import { registerDownload } from './download.ts';
import { registerHealth, registerRoutes } from './routes.ts';
import { registerSessionRoutes } from './session-routes.ts';
import { Router } from './router.ts';
import { authenticate, csrfOk } from './session.ts';
import { serveStatic } from './static.ts';
import { registerTus } from './tus.ts';
import { registerLibraryRoutes } from '../library/library-routes.ts';
import { libraryService } from '../library/wiring.ts';
import { clientIp, HttpError, RateLimiter, sendError } from './util.ts';

export type Role = 'all' | 'api' | 'file';

// ADR-0007: the same code runs as `api` (accounts, folders, metadata) and as `file` (tus uploads and downloads,
// the only role that touches the storage volume). `all` is for development and single-host setups.
export function buildRouter(role: Role = 'all'): Router {
  const router = new Router();
  registerHealth(router);
  if (role !== 'file') {
    registerRoutes(router);
    registerSessionRoutes(router);
    registerAuditRoutes(router);
    registerLibraryRoutes(router, { service: () => libraryService() });
  }
  if (role !== 'api') {
    registerTus(router);
    registerDownload(router);
  }
  return router;
}

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
// Requests that would create or extend an upload. Cancelling (DELETE) and reading progress stay allowed.
const UPLOAD_WRITES = new Set(['POST', 'PATCH']);

// General request budget per client address for the API, uploads and downloads (login has its own, stricter limiter).
// Health and metrics are not limited, so monitoring keeps working. Configure with API_RATE_LIMIT_PER_MINUTE.
const API_RATE_LIMIT_PER_MINUTE = Number(process.env.API_RATE_LIMIT_PER_MINUTE ?? 600);
const apiLimiter = new RateLimiter(API_RATE_LIMIT_PER_MINUTE, 60_000);

export function createHttpServer(app: App, router: Router = buildRouter()): http.Server {
  return http.createServer((req, res) => {
    void handle(app, router, req, res);
  });
}

async function handle(app: App, router: Router, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const started = Date.now();
  const method = req.method ?? 'GET';
  let url: URL;
  try {
    url = new URL(req.url ?? '/', 'http://localhost');
  } catch {
    res.writeHead(400);
    return void res.end();
  }
  const requestId = randomUUID();
  res.setHeader('X-Request-Id', requestId);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'"); // JSON answers; pages override it
  if (app.config.cookieSecure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');

  try {
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/files-')) {
      if (!apiLimiter.allow(`api:${clientIp(req, app.config.trustProxy)}`, Date.now())) {
        res.setHeader('Retry-After', '60');
        return sendError(res, 429, 'rate_limited');
      }
    }
    const match = router.match(method, url.pathname);
    if (match === null) {
      if ((method === 'GET' || method === 'HEAD') && !url.pathname.startsWith('/api/') && (await serveStatic(app.config.webRoot, url.pathname, res))) return;
      return sendError(res, 404, 'not_found');
    }
    if (match === 'method_not_allowed') return sendError(res, 405, 'method_not_allowed');

    const { route, params } = match;
    const ctx: Ctx = { app, req, res, url, params, user: null, session: null };
    if (route.options.auth) {
      const auth = await authenticate(app, req);
      if (auth === null) return sendError(res, 401, 'unauthorized');
      ctx.user = auth.user;
      ctx.session = auth.session;
      if (auth.user.mustChangePassword && route.options.allowPasswordChange !== true) return sendError(res, 403, 'password_change_required');
      if (!SAFE.has(method) && route.options.csrf !== false && !csrfOk(app, req, auth.session)) return sendError(res, 403, 'csrf_invalid');
    }
    // Kill switch: no new bytes are accepted while uploads are paused. Everything else keeps working.
    if (!app.config.uploadsEnabled && UPLOAD_WRITES.has(method) && url.pathname.startsWith('/files-upload')) {
      req.resume(); // drain the body so the client gets the answer instead of a reset
      return sendError(res, 503, 'uploads_disabled', { retryAfterHint: 'the scanner is being prepared' });
    }
    await route.handler(ctx);
  } catch (err) {
    if (res.headersSent) {
      res.destroy();
    } else if (err instanceof HttpError) {
      sendError(res, err.status, err.code);
    } else if ((err as { code?: string }).code === 'library_unavailable') {
      sendError(res, 503, 'library_unavailable');
    } else {
      app.log(`${requestId} ${method} ${url.pathname} failed: ${(err as Error).stack ?? String(err)}`);
      sendError(res, 500, 'internal_error', { requestId });
    }
  } finally {
    res.on('close', () => app.log(`${requestId} ${method} ${url.pathname} ${res.statusCode} ${Date.now() - started}ms`));
  }
}
