import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalize, chainHash, GENESIS_HASH, verifyChain, type StoredAudit } from './chain.ts';

// Builds a valid chain of n events the same way the database adapter will.
function buildChain(n: number): StoredAudit[] {
  const rows: StoredAudit[] = [];
  let prev = GENESIS_HASH;
  for (let i = 0; i < n; i++) {
    const event = { at: 1_000 + i, actorId: `u-${i % 3}`, action: 'file.rename', resourceType: 'file', resourceId: `f-${i}`, outcome: 'success', metadata: { seq: i } };
    const hash = chainHash(prev, event);
    rows.push({ id: `a-${i}`, ...event, prevHash: prev, rowHash: hash });
    prev = hash;
  }
  return rows;
}

test('canonical form does not depend on key order', () => {
  const a = canonicalize({ at: 5, actorId: null, action: 'x', outcome: 'success', metadata: { b: 2, a: { d: 1, c: 3 } } });
  const b = canonicalize({ metadata: { a: { c: 3, d: 1 }, b: 2 }, outcome: 'success', action: 'x', actorId: null, at: 5 });
  assert.equal(a, b);
});

test('an intact chain verifies end to end', () => {
  const rows = buildChain(10);
  assert.deepEqual(verifyChain(rows), { ok: true, checked: 10 });
  assert.deepEqual(verifyChain([]), { ok: true, checked: 0 });
});

test('changing the content of one row is detected at that row', () => {
  const rows = buildChain(5);
  rows[2] = { ...rows[2]!, outcome: 'denied' };
  assert.deepEqual(verifyChain(rows), { ok: false, checked: 2, brokenAt: 'a-2', reason: 'content_mismatch' });
});

test('deleting a row breaks the link at the row after the gap', () => {
  const rows = buildChain(5);
  rows.splice(1, 1);
  assert.deepEqual(verifyChain(rows), { ok: false, checked: 1, brokenAt: 'a-2', reason: 'link_mismatch' });
});

test('reordering rows breaks the link', () => {
  const rows = buildChain(4);
  [rows[1], rows[2]] = [rows[2]!, rows[1]!];
  const check = verifyChain(rows);
  assert.equal(check.ok, false);
});

test('a row without hashes is reported as missing_hash, not silently accepted', () => {
  const rows = buildChain(3);
  rows[1] = { ...rows[1]!, rowHash: null };
  assert.deepEqual(verifyChain(rows), { ok: false, checked: 1, brokenAt: 'a-1', reason: 'missing_hash' });
});
