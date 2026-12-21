import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reassignUserManager, revokeManagedUserSessions, listManagedUserSessions, revokeManagedUserSession, createOrgUnit } from './admin.ts';
import { setup } from './test-world.ts';
import { decideContentAccess } from '../policy/access-policy.ts';

test('user hierarchy administration', async (t) => {
  await t.test('allows a super admin to reassign a user and records before/after manager IDs', async () => {
    const w = await setup();
    const result = await reassignUserManager(w.deps, w.admin, w.userA1, w.regionB);
    assert.deepEqual(result, { ok: true, value: null });
    assert.equal((await w.repo.getUser(w.userA1))?.managedBy, w.regionB);
    assert.deepEqual(w.repo.auditLog.at(-1)?.metadata, { previousManagerId: w.regionA, newManagerId: w.regionB });
  });

  await t.test('rejects moving a region manager below another region manager', async () => {
    const w = await setup();
    const result = await reassignUserManager(w.deps, w.admin, w.regionA, w.regionB);
    assert.deepEqual(result, { ok: false, code: 'invalid_manager' });
    assert.equal((await w.repo.getUser(w.regionA))?.managedBy, w.admin);
  });

  await t.test('does not allow a region manager to move users outside the assigned hierarchy', async () => {
    const w = await setup();
    const result = await reassignUserManager(w.deps, w.regionA, w.userA1, w.regionB);
    assert.deepEqual(result, { ok: false, code: 'forbidden' });
  });

  await t.test('revokes every active session for a managed user and audits the action', async () => {
    const w = await setup();
    await w.repo.createSession({ id: 'session-1', userId: w.userA1, tokenHash: 'hash1', csrfSecret: 'csrf', createdAt: 1, lastSeenAt: 1, expiresAt: 9_999_999, revokedAt: null });
    const result = await revokeManagedUserSessions(w.deps, w.regionA, w.userA1);
    assert.deepEqual(result, { ok: true, value: null });
    assert.equal(w.repo.sessions.get('session-1')?.revokedAt, w.clock.now);
    assert.equal(w.repo.auditLog.at(-1)?.action, 'user.sessions.revoke_all');
  });
});

test('creates scoped organization groups and prevents out-of-scope members', async () => {
  const w = await setup();
  const { createOrganizationGroup, updateOrganizationGroupMembers } = await import('./admin.ts');
  const created = await createOrganizationGroup(w.deps, w.admin, 'Legal', [w.userA1, w.userA2]);
  assert.equal(created.ok, true);
  if (!created.ok) return;
  assert.deepEqual(await w.repo.listGroupMemberIds(created.value.groupId), [w.userA1, w.userA2]);
  const denied = await createOrganizationGroup(w.deps, w.regionA, 'Cross region', [w.userB1]);
  assert.deepEqual(denied, { ok: false, code: 'invalid_member' });
  const update = await updateOrganizationGroupMembers(w.deps, w.admin, created.value.groupId, [w.userA2]);
  assert.deepEqual(update, { ok: true, value: null });
  assert.deepEqual(await w.repo.listGroupMemberIds(created.value.groupId), [w.userA2]);
});

test('managers can inspect and revoke only sessions belonging to users in their scope', async () => {
  const w = await setup();
  await w.repo.createSession({ id: 'session-a', userId: w.userA1, tokenHash: 'hash-a', csrfSecret: 'secret-a', createdAt: 10, lastSeenAt: 20, expiresAt: 30, revokedAt: null });
  await w.repo.createSession({ id: 'session-b', userId: w.userB1, tokenHash: 'hash-b', csrfSecret: 'secret-b', createdAt: 10, lastSeenAt: 20, expiresAt: 30, revokedAt: null });
  const listed = await listManagedUserSessions(w.deps, w.regionA, w.userA1);
  assert.ok(listed.ok);
  if (listed.ok) assert.deepEqual(listed.value.map(x => x.id), ['session-a']);
  assert.deepEqual(await revokeManagedUserSession(w.deps, w.regionA, w.userA1, 'session-b'), { ok: false, code: 'not_found' });
  assert.deepEqual(await revokeManagedUserSession(w.deps, w.regionA, w.userA1, 'session-a'), { ok: true, value: null });
  assert.equal((await w.repo.getSession('session-a'))?.revokedAt, w.clock.now);
});

test('custom permission profiles are scoped to the organization and enforced by file access policy', async () => {
  const w = await setup();
  const { createCustomRoleProfile, assignCustomRoleProfile } = await import('./admin.ts');
  const created = await createCustomRoleProfile(w.deps, w.admin, 'Records reviewer', 'user', ['VIEW', 'MANAGE_VERSIONS']);
  assert.ok(created.ok);
  if (!created.ok) return;
  assert.deepEqual(await assignCustomRoleProfile(w.deps, w.admin, w.userA2, created.value.roleId), { ok: true, value: null });
  const user = await w.repo.getUser(w.userA2);
  assert.deepEqual(user?.customPermissions, ['VIEW', 'MANAGE_VERSIONS']);
  assert.equal(user?.customRoleName, 'Records reviewer');
  assert.deepEqual(decideContentAccess({ actor: user!, owner: { id: w.userA1, managedBy: w.regionA }, permission: 'MANAGE_VERSIONS' }), { allowed: true, via: 'custom_role', audit: true });
  assert.deepEqual(decideContentAccess({ actor: user!, owner: { id: w.userB1, managedBy: w.regionB }, permission: 'MANAGE_VERSIONS' }), { allowed: false, reason: 'no_grant' });
  const invalid = await createCustomRoleProfile(w.deps, w.regionA, 'Manager override', 'region_manager', ['SHARE']);
  assert.deepEqual(invalid, { ok: false, code: 'forbidden' });
});

test('organization units can be created as a validated parent-child hierarchy', async () => {
  const w = await setup();
  const root = await createOrgUnit(w.deps, w.admin, 'North region');
  assert.ok(root.ok);
  if (!root.ok) return;
  const child = await createOrgUnit(w.deps, w.admin, 'Operations', root.value.id);
  assert.ok(child.ok);
  if (!child.ok) return;
  assert.equal((await w.repo.listOrgUnits()).find(x => x.id === child.value.id)?.parentId, root.value.id);
  assert.deepEqual(await createOrgUnit(w.deps, w.admin, 'Operations', root.value.id), { ok: false, code: 'name_taken' });
});
