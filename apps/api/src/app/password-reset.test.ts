import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryRepo } from './memory-repo.ts';

test('password reset tokens expire and can only be consumed once', async () => {
  const repo = new MemoryRepo();
  await repo.insertPasswordResetToken({
    id: 'reset-1', userId: 'user-1', tokenHash: 'a'.repeat(64), expiresAt: 2_000,
    consumedAt: null, requestedIp: '127.0.0.1', createdAt: 1_000,
  });
  assert.equal((await repo.getPasswordResetToken('a'.repeat(64), 1_500))?.userId, 'user-1');
  assert.equal(await repo.consumePasswordResetToken('a'.repeat(64), 1_500), 'user-1');
  assert.equal(await repo.getPasswordResetToken('a'.repeat(64), 1_600), undefined);
  assert.equal(await repo.consumePasswordResetToken('a'.repeat(64), 1_600), undefined);
});

test('a new reset request invalidates earlier unconsumed tokens for the same user', async () => {
  const repo = new MemoryRepo();
  await repo.insertPasswordResetToken({
    id: 'reset-old', userId: 'user-1', tokenHash: 'b'.repeat(64), expiresAt: 5_000,
    consumedAt: null, requestedIp: null, createdAt: 1_000,
  });
  await repo.insertPasswordResetToken({
    id: 'reset-new', userId: 'user-1', tokenHash: 'c'.repeat(64), expiresAt: 6_000,
    consumedAt: null, requestedIp: null, createdAt: 2_000,
  });
  assert.equal(await repo.consumePasswordResetToken('b'.repeat(64), 2_500), undefined);
  assert.equal(await repo.consumePasswordResetToken('c'.repeat(64), 2_500), 'user-1');
});
