import { verifyChain, type StoredAudit } from '../audit/chain.ts';
import type { UserRecord } from '../app/ports.ts';
import type { Ctx } from './context.ts';
import type { Router } from './router.ts';
import { sendError, sendJson } from './util.ts';

// Only repositories that keep the hash chain can answer this (the PostgreSQL adapter does; the in-memory one does not).
type ChainReader = { readAuditChain(): Promise<StoredAudit[]> };
const hasChain = (repo: unknown): repo is ChainReader => typeof (repo as Partial<ChainReader>).readAuditChain === 'function';

export function registerAuditRoutes(r: Router): void {
  // Super admin only: checks the whole audit history and reports the first broken row, if any.
  // Rows written before the chain existed (no hash) are allowed only before the first chained row; a hashless row
  // that appears after the chain started is itself reported as tampering.
  r.add('GET', '/api/v1/audit/verify', { auth: true }, async (ctx: Ctx) => {
    const actor = ctx.user as UserRecord;
    if (actor.role !== 'super_admin') return sendError(ctx.res, 403, 'forbidden');
    const repo = ctx.app.deps.repo;
    if (!hasChain(repo)) return sendError(ctx.res, 501, 'audit_chain_unavailable');
    const rows = await repo.readAuditChain();
    const firstChained = rows.findIndex((row) => row.rowHash !== null);
    if (firstChained === -1) {
      sendJson(ctx.res, 200, { ok: true, checked: 0, legacyRows: rows.length, totalRows: rows.length, verifiedAt: ctx.app.deps.now() });
      return;
    }
    const check = verifyChain(rows.slice(firstChained));
    sendJson(ctx.res, 200, { ...check, legacyRows: firstChained, totalRows: rows.length, verifiedAt: ctx.app.deps.now() });
  });
}
