import { createHash } from 'node:crypto';

// Tamper-evident audit chain. Each audit row stores the hash of the previous row (prevHash) and its own hash (rowHash),
// computed over its canonical content. Changing, reordering or deleting any row breaks the chain at that point.
// This module is pure: the database adapter stores the values, and verification can run on any exported range.

export const GENESIS_HASH = '0'.repeat(64);

export interface ChainableAudit {
  at: number;
  actorId: string | null;
  action: string;
  resourceType?: string | null;
  resourceId?: string | null;
  outcome: string;
  metadata?: Record<string, unknown> | null;
}

export interface StoredAudit extends ChainableAudit {
  id: string;
  prevHash: string | null;
  rowHash: string | null;
}

export type ChainCheck =
  | { ok: true; checked: number }
  | { ok: false; checked: number; brokenAt: string; reason: 'missing_hash' | 'link_mismatch' | 'content_mismatch' };

// Keys are sorted at every level, so the same event always produces the same bytes regardless of insertion order.
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, sortKeys(item)]),
    );
  }
  return value;
}

export function canonicalize(e: ChainableAudit): string {
  return JSON.stringify(
    sortKeys({
      at: e.at,
      actorId: e.actorId ?? null,
      action: e.action,
      resourceType: e.resourceType ?? null,
      resourceId: e.resourceId ?? null,
      outcome: e.outcome,
      metadata: e.metadata ?? null,
    }),
  );
}

export function chainHash(prevHash: string, e: ChainableAudit): string {
  return createHash('sha256').update(prevHash).update('|').update(canonicalize(e)).digest('hex');
}

// Verifies rows in their stored order (oldest first). Stops at the first broken link and reports where.
export function verifyChain(rowsInOrder: StoredAudit[]): ChainCheck {
  let prev = GENESIS_HASH;
  let checked = 0;
  for (const row of rowsInOrder) {
    if (row.prevHash === null || row.rowHash === null) return { ok: false, checked, brokenAt: row.id, reason: 'missing_hash' };
    if (row.prevHash !== prev) return { ok: false, checked, brokenAt: row.id, reason: 'link_mismatch' };
    if (chainHash(prev, row) !== row.rowHash) return { ok: false, checked, brokenAt: row.id, reason: 'content_mismatch' };
    prev = row.rowHash;
    checked++;
  }
  return { ok: true, checked };
}

// Whole-history check: rows written before the chain existed (no hash) may only come first. The chain starts at the
// first hashed row; a hashless row after that point is reported as missing_hash (it cannot be legitimate history).
export function verifyHistory(rowsOldestFirst: StoredAudit[]): ChainCheck & { legacyRows: number; totalRows: number } {
  const firstChained = rowsOldestFirst.findIndex((row) => row.rowHash !== null);
  if (firstChained === -1) return { ok: true, checked: 0, legacyRows: rowsOldestFirst.length, totalRows: rowsOldestFirst.length };
  const check = verifyChain(rowsOldestFirst.slice(firstChained));
  return { ...check, legacyRows: firstChained, totalRows: rowsOldestFirst.length };
}
