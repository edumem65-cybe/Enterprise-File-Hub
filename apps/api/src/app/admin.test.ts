import { describe, expect, it } from 'vitest';
import { reassignUserManager, revokeManagedUserSessions } from './admin.ts';
import { setup } from './test-world.ts';

describe('user hierarchy administration', () => {
  it('allows a super admin to reassign a user and records before/after manager IDs', async () => {
    const w = await setup();
    const result = await reassignUserManager(w.deps, w.admin, w.userA1, w.regionB);
    expect(result).toEqual({ ok: true, value: null });
    expect((await w.repo.getUser(w.userA1))?.managedBy).toBe(w.regionB);
    expect(w.repo.auditLog.at(-1)?.metadata).toMatchObject({ previousManagerId: w.regionA, newManagerId: w.regionB });
  });

  it('rejects moving a region manager below another region manager', async () => {
    const w = await setup();
    const result = await reassignUserManager(w.deps, w.admin, w.regionA, w.regionB);
    expect(result).toMatchObject({ ok: false, code: 'invalid_manager' });
    expect((await w.repo.getUser(w.regionA))?.managedBy).toBe(w.admin);
  });

  it('does not allow a region manager to move users outside the assigned hierarchy', async () => {
    const w = await setup();
    const result = await reassignUserManager(w.deps, w.regionA, w.userA1, w.regionB);
    expect(result).toMatchObject({ ok: false, code: 'forbidden' });
  });

  it('revokes every active session for a managed user and audits the action', async () => {
    const w = await setup();
    await w.repo.createSession({ id: 'session-1', userId: w.userA1, tokenHash: 'hash1', csrfSecret: 'csrf', createdAt: 1, lastSeenAt: 1, expiresAt: 9_999_999, revokedAt: null });
    const result = await revokeManagedUserSessions(w.deps, w.regionA, w.userA1);
    expect(result).toEqual({ ok: true, value: null });
    expect(w.repo.sessions.get('session-1')?.revokedAt).toBe(w.clock.now);
    expect(w.repo.auditLog.at(-1)?.action).toBe('user.sessions.revoke_all');
  });
});

it('creates scoped organization groups and prevents out-of-scope members', async () => {
  const w = await setup();
  const { createOrganizationGroup, updateOrganizationGroupMembers } = await import('./admin.ts');
  const created = await createOrganizationGroup(w.deps, w.admin, 'Legal', [w.userA1, w.userA2]);
  expect(created.ok).toBe(true);
  if (!created.ok) return;
  expect(await w.repo.listGroupMemberIds(created.value.groupId)).toEqual([w.userA1, w.userA2]);
  const denied = await createOrganizationGroup(w.deps, w.regionA, 'Cross region', [w.userB1]);
  expect(denied).toMatchObject({ ok: false, code: 'invalid_member' });
  const update = await updateOrganizationGroupMembers(w.deps, w.admin, created.value.groupId, [w.userA2]);
  expect(update).toEqual({ ok: true, value: null });
  expect(await w.repo.listGroupMemberIds(created.value.groupId)).toEqual([w.userA2]);
});
