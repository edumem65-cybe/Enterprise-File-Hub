import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canApprove, canManagePublication, canSeePublication, initialStatus, isPubliclyVisible, publicDownloadAllowed, statsScope, type Publication, type Viewer } from './policy.ts';

const admin: Viewer = { id: 'A', role: 'super_admin' };
const manager: Viewer = { id: 'M', role: 'region_manager' };
const otherManager: Viewer = { id: 'M2', role: 'region_manager' };
const userOfM: Viewer = { id: 'U1', role: 'user' };
const userOfOther: Viewer = { id: 'U2', role: 'user' };

const pub = (over: Partial<Publication> & { publisherId: string; createdBy: string | null }): Publication => ({
  id: 'p-' + over.publisherId,
  publisher: { id: over.publisherId, createdBy: over.createdBy },
  status: over.status ?? 'approved',
  unpublishedAt: over.unpublishedAt ?? null,
});

const byU1 = pub({ publisherId: 'U1', createdBy: 'M' });
const byU2 = pub({ publisherId: 'U2', createdBy: 'M2' });
const byM = pub({ publisherId: 'M', createdBy: 'A' });
const byA = pub({ publisherId: 'A', createdBy: null });

test('super admin sees every publication', () => {
  for (const p of [byU1, byU2, byM, byA]) assert.equal(canSeePublication(admin, p), true);
});

test('region manager sees publications of users they created, and their own, not others', () => {
  assert.equal(canSeePublication(manager, byU1), true);
  assert.equal(canSeePublication(manager, byU2), false);
  assert.equal(canSeePublication(manager, byM), true);
  assert.equal(canSeePublication(manager, byA), false);
});

test('user sees only their own publications', () => {
  assert.equal(canSeePublication(userOfM, byU1), true);
  assert.equal(canSeePublication(userOfM, byU2), false);
  assert.equal(canSeePublication(userOfOther, byU1), false);
});

test('public library shows only approved and active publications', () => {
  assert.equal(isPubliclyVisible(byU1), true);
  assert.equal(isPubliclyVisible(pub({ publisherId: 'U1', createdBy: 'M', status: 'pending' })), false);
  assert.equal(isPubliclyVisible(pub({ publisherId: 'U1', createdBy: 'M', status: 'rejected' })), false);
  assert.equal(isPubliclyVisible(pub({ publisherId: 'U1', createdBy: 'M', unpublishedAt: 1 })), false);
});

test('user publications start pending; super admin publications start approved', () => {
  assert.equal(initialStatus(userOfM), 'pending');
  assert.equal(initialStatus(manager), 'pending');
  assert.equal(initialStatus(admin), 'approved');
});

test('approval: super admin approves any pending; manager only users they created; nobody approves own work except admin', () => {
  const pendingU1 = pub({ publisherId: 'U1', createdBy: 'M', status: 'pending' });
  const pendingU2 = pub({ publisherId: 'U2', createdBy: 'M2', status: 'pending' });
  const pendingM = pub({ publisherId: 'M', createdBy: 'A', status: 'pending' });
  assert.equal(canApprove(admin, pendingU1), true);
  assert.equal(canApprove(admin, pendingM), true);
  assert.equal(canApprove(manager, pendingU1), true);
  assert.equal(canApprove(manager, pendingU2), false);
  assert.equal(canApprove(manager, pendingM), false);
  assert.equal(canApprove(userOfM, pendingU1), false);
  assert.equal(canApprove(admin, byU1), false, 'an approved publication has nothing to approve');
});

test('manage: publisher, super admin, or the manager who created the publisher; not after withdrawal', () => {
  assert.equal(canManagePublication(userOfM, byU1), false, 'U1 is userOfM? no: userOfM has id U1 -> true');
  assert.equal(canManagePublication({ id: 'U1', role: 'user' }, byU1), true);
  assert.equal(canManagePublication(manager, byU1), true);
  assert.equal(canManagePublication(otherManager, byU1), false);
  assert.equal(canManagePublication(admin, byU1), true);
  assert.equal(canManagePublication(admin, pub({ publisherId: 'U1', createdBy: 'M', unpublishedAt: 5 })), false);
});

test('statistics scope follows the same visibility as the lists', () => {
  const all = [byU1, byU2, byM, byA];
  assert.deepEqual(statsScope(admin, all).map((p) => p.id).sort(), all.map((p) => p.id).sort());
  assert.deepEqual(statsScope(manager, all).map((p) => p.id).sort(), [byU1.id, byM.id].sort());
  assert.deepEqual(statsScope(userOfM, all).map((p) => p.id), [byU1.id]);
});

test('public download needs an approved publication, a clean version and an active file', () => {
  assert.equal(publicDownloadAllowed(byU1, true, true), true);
  assert.equal(publicDownloadAllowed(byU1, false, true), false);
  assert.equal(publicDownloadAllowed(byU1, true, false), false);
  assert.equal(publicDownloadAllowed(pub({ publisherId: 'U1', createdBy: 'M', status: 'pending' }), true, true), false);
});
