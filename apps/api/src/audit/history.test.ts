import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chainHash, GENESIS_HASH, verifyHistory, type StoredAudit } from './chain.ts';

function chained(n: number, prefix = 'c'): StoredAudit[] {
  const rows: StoredAudit[] = [];
  let prev = GENESIS_HASH;
  for (let i = 0; i < n; i++) {
    const event = { at: 1_000 + i, actorId: null, action: 'x', outcome: 'success', metadata: { i } };
    const hash = chainHash(prev, event);
    rows.push({ id: `${prefix}-${i}`, ...event, prevHash: prev, rowHash: hash });
    prev = hash;
  }
  return rows;
}

const legacy = (n: number): StoredAudit[] =>
  Array.from({ length: n }, (_, i) => ({ id: `old-${i}`, at: i, actorId: null, action: 'old', outcome: 'success', metadata: null, prevHash: null, rowHash: null }));

test('history with only legacy rows reports them and checks nothing', () => {
  assert.deepEqual(verifyHistory(legacy(3)), { ok: true, checked: 0, legacyRows: 3, totalRows: 3 });
});

test('legacy rows followed by an intact chain verify, and the legacy count is reported', () => {
  assert.deepEqual(verifyHistory([...legacy(2), ...chained(4)]), { ok: true, checked: 4, legacyRows: 2, totalRows: 6 });
});

test('a hashless row after the chain started is reported as tampering', () => {
  const rows = [...chained(3), { ...legacy(1)[0]!, id: 'injected' }];
  const result = verifyHistory(rows);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, 'missing_hash');
});

test('empty history is valid', () => {
  assert.deepEqual(verifyHistory([]), { ok: true, checked: 0, legacyRows: 0, totalRows: 0 });
});
