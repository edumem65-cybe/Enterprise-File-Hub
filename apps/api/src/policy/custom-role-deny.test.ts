import test from 'node:test';
import assert from 'node:assert/strict';
import { decideContentAccess } from './access-policy.ts';
import type { Actor } from './types.ts';

const owner = { id: 'owner', managedBy: null, role: 'user' as const, status: 'active' as const };

test('custom deny overrides manager scope, ACL and shares', () => {
  const actor: Actor = {
    id: 'manager', role: 'region_manager', managedBy: null, status: 'active',
    customPermissions: ['VIEW'], customDenyPermissions: ['VIEW'],
  };
  const decision = decideContentAccess({
    actor, owner: { ...owner, managedBy: actor.id }, permission: 'VIEW',
    aclPermissions: new Set(['VIEW']), sharePermissions: new Set(['VIEW']),
  });
  assert.deepEqual(decision, { allowed: false, reason: 'custom_denied' });
});

test('custom deny does not remove owner access', () => {
  const actor: Actor = { id: 'owner', role: 'user', managedBy: null, status: 'active', customDenyPermissions: ['VIEW'] };
  const decision = decideContentAccess({ actor, owner, permission: 'VIEW' });
  assert.equal(decision.allowed, true);
});

test('super admin retains break-glass access despite custom deny', () => {
  const actor: Actor = { id: 'root', role: 'super_admin', managedBy: null, status: 'active', customDenyPermissions: ['VIEW'] };
  const decision = decideContentAccess({ actor, owner, permission: 'VIEW' });
  assert.equal(decision.allowed, true);
});
