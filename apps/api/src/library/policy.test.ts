import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canConfirmPublication, canManagePublication, canSeePublication, initialStatus, isPubliclyVisible, publicDownloadAllowed, statsScope, type Publication, type Viewer } from './policy.ts';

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

test('public library shows only confirmed and active publications', () => {
  assert.equal(isPubliclyVisible(byU1), true);
  assert.equal(isPubliclyVisible(pub('U1', 'M', { status: 'pending' })), false);
  assert.equal(isPubliclyVisible(pub('U1', 'M', { status: 'rejected' })), false);
  assert.equal(isPubliclyVisible(pub('U1', 'M', { unpublishedAt: 1 })), false);
});

test('every new publication waits for a confirmation, including the super admin', () => {
  assert.equal(initialStatus(), 'pending');
});

test('security confirmation is available at every level for the publications that level can see', () => {
  const pendingU1 = pub('U1', 'M', { status: 'pending' });
  const pendingU2 = pub('U2', 'M2', { status: 'pending' });
  const pendingM = pub('M', 'A', { status: 'pending' });
  assert.equal(canConfirmPublication(userU1, pendingU1), true, 'owner confirms own');
  assert.equal(canConfirmPublication(userU2, pendingU1), false);
  assert.equal(canConfirmPublication(manager, pendingU1), true, 'manager confirms users they created');
  assert.equal(canConfirmPublication(manager, pendingU2), false, 'manager cannot confirm others');
  assert.equal(canConfirmPublication(manager, pendingM), true, 'manager confirms own');
  assert.equal(canConfirmPublication(admin, pendingU2), true, 'super admin confirms any');
  assert.equal(canConfirmPublication(admin, byU1), false, 'an approved publication has nothing to confirm');
});

test('full management of visible publications at every level; nothing after withdrawal', () => {
  assert.equal(canManagePublication(userU1, byU1), true);
  assert.equal(canManagePublication(userU2, byU1), false);
  assert.equal(canManagePublication(manager, byU1), true);
  assert.equal(canManagePublication(manager, byU2), false);
  assert.equal(canManagePublication(admin, byU2), true);
  assert.equal(canManagePublication(admin, pub('U1', 'M', { unpublishedAt: 5 })), false);
});

test('statistics scope follows the same visibility as the lists', () => {
  const all = [byU1, byU2, byM, byA];
  const ids = (xs: Publication[]) => xs.map((p) => p.id).sort();
  assert.deepEqual(ids(statsScope(admin, all)), ids(all));
  assert.deepEqual(ids(statsScope(manager, all)), ids([byU1, byM]));
  assert.deepEqual(ids(statsScope(userU1, all)), ids([byU1]));
});

test('public download needs a confirmed publication, a clean version and an active file', () => {
  assert.equal(publicDownloadAllowed(byU1, true, true), true);
  assert.equal(publicDownloadAllowed(byU1, false, true), false);
  assert.equal(publicDownloadAllowed(byU1, true, false), false);
  assert.equal(publicDownloadAllowed(pub('U1', 'M', { status: 'pending' }), true, true), false);
});
