import { readFile, stat } from 'node:fs/promises';
import type { ServerResponse } from 'node:http';
import path from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8',
};

export const PAGE_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

// Serves the web client (apps/web/public). Paths are resolved inside the web root only.
export async function serveStatic(root: string, pathname: string, res: ServerResponse): Promise<boolean> {
  const rel = pathname === '/' ? '/index.html' : pathname;
  const base = path.resolve(root);
  const full = path.resolve(base, '.' + rel);
  if (full !== base && !full.startsWith(base + path.sep)) return false;
  try {
    if (!(await stat(full)).isFile()) return false;
    const ext = path.extname(full).toLowerCase();
    const type = TYPES[ext];
    if (type === undefined) return false;
    const body = await readFile(full);
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': String(body.length),
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
      'Content-Security-Policy': PAGE_CSP,
    });
    res.end(body);
    return true;
  } catch {
    return false;
  }
}
