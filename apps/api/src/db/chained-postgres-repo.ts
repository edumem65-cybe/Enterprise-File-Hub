import { chainHash, GENESIS_HASH, type ChainableAudit, type StoredAudit } from '../audit/chain.ts';
import type { AuditEvent } from '../app/ports.ts';
import { PostgresRepo, type SqlPool, type SqlRunner } from './postgres-repo.ts';

// Advisory lock key for the audit chain (any constant unique within this application).
const AUDIT_CHAIN_LOCK = 727275;

// PostgreSQL repository whose audit writes are linked into a hash chain (see audit/chain.ts).
// Each new row stores the hash of the last hashed row (prev_hash) and its own hash (row_hash). Writes are serialized
// by an advisory lock that is held until the surrounding transaction ends, so two writers can never link to the same
// predecessor. Rows written before migration 0014 have no hash and are reported by the verifier instead of being changed.
export class ChainedPostgresRepo extends PostgresRepo {
  // Named differently from the base class's private `pool` to avoid a TypeScript declaration clash.
  private readonly sqlPool: SqlPool;

  constructor(pool: SqlPool) {
    super(pool);
    this.sqlPool = pool;
  }

  // The connection of the current transaction, or the pool when no transaction is open.
  // PostgresRepo keeps this accessor private; it is read here so the chain write joins the same transaction.
  private runner(): SqlRunner {
    const accessor = this as unknown as { db(): SqlRunner };
    return accessor.db?.call(this) ?? this.sqlPool;
  }

  override async audit(e: AuditEvent): Promise<void> {
    await this.transaction(async () => {
      const db = this.runner();
      await db.query('SELECT pg_advisory_xact_lock($1)', [AUDIT_CHAIN_LOCK]);
      const last = await db.query('SELECT row_hash FROM audit_events WHERE row_hash IS NOT NULL ORDER BY id DESC LIMIT 1');
      const prev = (last.rows[0]?.row_hash as string | undefined) ?? GENESIS_HASH;
      const event: ChainableAudit = {
        at: e.at,
        actorId: e.actorId ?? null,
        action: e.action,
        resourceType: e.resourceType ?? null,
        resourceId: e.resourceId ?? null,
        outcome: e.outcome,
        metadata: e.metadata ?? null,
      };
      await db.query(
        `INSERT INTO audit_events (occurred_at, actor_id, action, resource_type, resource_id, outcome, metadata, prev_hash, row_hash)
         VALUES (to_timestamp($1::bigint / 1000.0), $2, $3, $4, $5, $6, $7::jsonb, $8, $9)`,
        [e.at, event.actorId, event.action, event.resourceType, event.resourceId, event.outcome, JSON.stringify(event.metadata), prev, chainHash(prev, event)],
      );
    });
  }

  // Every audit row, oldest first, in the shape the verifier expects. Legacy rows (no hash) are included;
  // the verifier decides how to treat them.
  async readAuditChain(): Promise<StoredAudit[]> {
    const r = await this.runner().query(
      `SELECT id, occurred_at, actor_id, action, resource_type, resource_id, outcome, metadata, prev_hash, row_hash
         FROM audit_events ORDER BY id ASC`,
    );
    return r.rows.map((x) => ({
      id: String(x.id),
      at: (x.occurred_at as Date).getTime(),
      actorId: (x.actor_id as string | null) ?? null,
      action: String(x.action),
      resourceType: (x.resource_type as string | null) ?? null,
      resourceId: (x.resource_id as string | null) ?? null,
      outcome: String(x.outcome),
      metadata: (x.metadata as Record<string, unknown> | null) ?? null,
      prevHash: (x.prev_hash as string | null) ?? null,
      rowHash: (x.row_hash as string | null) ?? null,
    }));
  }
}
