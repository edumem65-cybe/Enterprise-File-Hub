import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canApprove, canManagePublication, canSeePublication, initialStatus, isPubliclyVisible, publicDownloadAllowed, statsScope, type Publication, type Viewer } from './policy.ts';

const admin: Viewer = { id: 'A', role: 'super_admin' };
const manager: Viewer = { id: 'M', role: 'region_manager' };
const otherManager: Viewer = { id: 'M2', role: 'region_manager' };
const userU1: Viewer = { id: 'U1', role: 'user' };
const userU2: Viewer = { id: 'U2', role: 'user' };

const pub = (publisherId: string, createdBy: string | null, over: Partial<Pick<Publication, 'status' | 'unpublishedAt'>> = {}): Publication => ({
  id: 'p-' + publisherId,
  publisher: { id: publisherId, createdBy },
  status: over.status ?? 'approved',
  unpublishedAt: over.unpublishedAt ?? null,
});

// U1 was created by manager M; U2 was created by manager M2; M was created by admin A; A has no creator.
const byU1 = pub('U1', 'M');
const byU2 = pub('U2', 'M2');
const byM = pub('M', 'A');
const byA = pub('A', null);

test('super admin sees every publication', () => {
  for (const p of [byU1, byU2, byM, byA]) assert.equal(canSeePublication(admin, p), true);
});

test('region manager sees publications of users they created, and their own, not others', () => {
  assert.equal(canSeePublication(manager, byU1), true);
  assert.equal(canSeePublication(manager, byU2), false);
  assert.equal(canSeePublication(manager, byM), true, 'own publication is visible');
  assert.equal(canSeePublication(manager, byA), false);
});

test('user sees only their own publications', () => {
  assert.equal(canSeePublication(userU1, byU1), true);
  assert.equal(canSeePublication(userU1, byU2), false);
  assert.equal(canSeePublication(userU2, byU1), false);
});

test('public library shows only approved and active publications', () => {
  assert.equal(isPubliclyVisible(byU1), true);
  assert.equal(isPubliclyVisible(pub('U1', 'M', { status: 'pending' })), false);
  assert.equal(isPubliclyVisible(pub('U1', 'M', { status: 'rejected' })), false);
  assert.equal(isPubliclyVisible(pub('U1', 'M', { unpublishedAt: 1 })), false);
});

test('user publications start pending; super admin publications start approved', () => {
  assert.equal(initialStatus(userU1), 'pending');
  assert.equal(initialStatus(manager), 'pending');
  assert.equal(initialStatus(admin), 'approved');
});

test('approval: admin approves any pending; manager only users they created; nobody approves own work except admin', () => {
  const pendingU1 = pub('U1', 'M', { status: 'pending' });
  const pendingU2 = pub('U2', 'M2', { status: 'pending' });
  const pendingM = pub('M', 'A', { status: 'pending' });
  assert.equal(canApprove(admin, pendingU1), true);
  assert.equal(canApprove(admin, pendingM), true);
  assert.equal(canApprove(manager, pendingU1), true);
  assert.equal(canApprove(manager, pendingU2), false);
  assert.equal(canApprove(manager, pendingM), false, 'a manager cannot approve their own work');
  assert.equal(canApprove(userU1, pendingU1), false);
  assert.equal(canApprove(admin, byU1), false, 'an approved publication has nothing to approve');
});

test('manage: publisher, admin, or the manager who created the publisher; not after withdrawal', () => {
  assert.equal(canManagePublication(userU1, byU1), true, 'the publisher manages their own publication');
  assert.equal(canManagePublication(userU2, byU1), false);
  assert.equal(canManagePublication(manager, byU1), true);
  assert.equal(canManagePublication(otherManager, byU1), false);
  assert.equal(canManagePublication(admin, byU1), true);
  assert.equal(canManagePublication(admin, pub('U1', 'M', { unpublishedAt: 5 })), false);
});

test('statistics scope follows the same visibility as the lists', () => {
  const all = [byU1, byU2, byM, byA];
  const ids = (xs: Publication[]) => xs.map((p) => p.id).sort();
  assert.deepEqual(ids(statsScope(admin, all)), ids(all));
  assert.deepEqual(ids(statsScope(manager, all)), ids([byU1, byM]));
  assert.deepEqual(ids(statsScope(userU1, all)), ids([byU1]));
});

test('public download needs an approved publication, a clean version and an active file', () => {
  assert.equal(publicDownloadAllowed(byU1, true, true), true);
  assert.equal(publicDownloadAllowed(byU1, false, true), false);
  assert.equal(publicDownloadAllowed(byU1, true, false), false);
  assert.equal(publicDownloadAllowed(pub('U1', 'M', { status: 'pending' }), true, true), false);
});
