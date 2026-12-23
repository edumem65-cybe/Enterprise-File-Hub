import { verifyHistory, type StoredAudit } from '../audit/chain.ts';
import type { UserRecord } from '../app/ports.ts';
import type { Ctx } from './context.ts';
import type { Router } from './router.ts';
import { sendError, sendJson } from './util.ts';

// Only repositories that keep the hash chain can answer this (the PostgreSQL adapter does; the in-memory one does not).
type ChainReader = { readAuditChain(): Promise<StoredAudit[]> };
const hasChain = (repo: unknown): repo is ChainReader => typeof (repo as Partial<ChainReader>).readAuditChain === 'function';

export function registerAuditRoutes(r: Router): void {
  // Super admin only: checks the whole audit history and reports the first broken row, if any (see verifyHistory).
  r.add('GET', '/api/v1/audit/verify', { auth: true }, async (ctx: Ctx) => {
    const actor = ctx.user as UserRecord;
    if (actor.role !== 'super_admin') return sendError(ctx.res, 403, 'forbidden');
    const repo = ctx.app.deps.repo;
    if (!hasChain(repo)) return sendError(ctx.res, 501, 'audit_chain_unavailable');
    const result = verifyHistory(await repo.readAuditChain());
    sendJson(ctx.res, 200, { ...result, verifiedAt: ctx.app.deps.now() });
  });
}
