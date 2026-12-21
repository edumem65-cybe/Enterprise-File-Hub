import { randomBytes } from 'node:crypto';
import { checkPasswordPolicy, hashPassword, verifyPassword } from '../auth/password.ts';
import { canManageUser, userScope } from '../policy/access-policy.ts';
import type { Usage } from '../policy/quota.ts';
import type { ContentPermission } from '../policy/types.ts';
import { parseCsv } from '../users/csv.ts';
import type { FieldError } from '../users/user-input.ts';
import { validateNewUser } from '../users/user-input.ts';
import type { Deps, CustomRoleRecord, GroupRecord, OrgUnitRecord, QuotaProfileRecord, UserRecord } from './ports.ts';
import { activeActor, createUser, fail } from './use-cases.ts';
import type { Result } from './use-cases.ts';

export function temporaryPassword(): string {
  return randomBytes(15).toString('base64url'); // 20 characters, shown once to the manager who created the account
}

export interface UserWithUsage {
  user: UserRecord;
  usage: Usage;
}

export async function listUsers(deps: Deps, actorId: string, q: string | undefined, limit: number, offset: number): Promise<Result<UserWithUsage[]>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const users = await deps.repo.listUsers(userScope(actor), q, Math.min(Math.max(limit, 1), 100), Math.max(offset, 0));
  const out: UserWithUsage[] = [];
  for (const user of users) out.push({ user, usage: await deps.repo.getUsage(user.id) });
  return { ok: true, value: out };
}

async function orgUnitExists(deps: Deps, nameOrId: string): Promise<boolean> {
  return (await deps.repo.listOrgUnits()).some((o) => o.id === nameOrId || o.name === nameOrId);
}

export async function createUserWithPassword(
  deps: Deps,
  actorId: string,
  raw: Record<string, string | undefined>,
  parentId?: string,
): Promise<Result<{ userId: string; temporaryPassword: string }>> {
  if (raw.org_unit !== undefined && raw.org_unit.trim() !== '' && !(await orgUnitExists(deps, raw.org_unit.trim()))) {
    return fail('validation', [{ field: 'org_unit', code: 'invalid' }]);
  }
  const password = temporaryPassword();
  const created = await createUser(deps, actorId, raw, parentId, { passwordHash: await hashPassword(password) });
  return created.ok ? { ok: true, value: { userId: created.value.userId, temporaryPassword: password } } : created;
}

export interface ImportRowResult {
  line: number;
  ok: boolean;
  email?: string;
  userId?: string;
  temporaryPassword?: string;
  code?: string;
  errors?: FieldError[];
}

// Bulk creation from CSV: every row is validated and created on its own, and every failure is reported with its line.
export async function importUsers(deps: Deps, actorId: string, csv: string, parentId?: string): Promise<Result<ImportRowResult[]>> {
  const parsed = parseCsv(csv);
  if (!parsed.ok) return fail(parsed.error);
  const profiles = new Map((await deps.repo.listQuotaProfiles()).map((p) => [p.name, { quotaBytes: p.quotaBytes, maxFiles: p.maxFiles }]));
  const scoped: Deps = { ...deps, quotaProfiles: profiles };
  const results: ImportRowResult[] = [];
  for (const row of parsed.rows) {
    const check = validateNewUser(row.values, profiles);
    if (!check.ok) {
      results.push({ line: row.line, ok: false, code: 'validation', errors: check.errors });
      continue;
    }
    const r = await createUserWithPassword(scoped, actorId, row.values, parentId);
    results.push(r.ok ? { line: row.line, ok: true, email: check.value.email, userId: r.value.userId, temporaryPassword: r.value.temporaryPassword } : { line: row.line, ok: false, code: r.code, ...(r.errors ? { errors: r.errors } : {}) });
  }
  await deps.repo.audit({ at: deps.now(), actorId, action: 'user.import', outcome: 'success', metadata: { rows: results.length, created: results.filter((x) => x.ok).length } });
  return { ok: true, value: results };
}

export async function setUserLimits(deps: Deps, actorId: string, targetId: string, quotaBytes: bigint, maxFiles: number): Promise<Result<null>> {
  const actor = await activeActor(deps, actorId);
  const target = await deps.repo.getUser(targetId);
  if (actor === undefined) return fail('unauthorized');
  if (target === undefined || !canManageUser(actor, target, 'set_quota') || target.role === 'super_admin') return fail('not_found');
  if (quotaBytes <= 0n || !Number.isInteger(maxFiles) || maxFiles < 1) return fail('validation', [{ field: 'quota', code: 'invalid' }]);
  await deps.repo.updateUser({ ...target, quotaBytes, maxFiles });
  await deps.repo.audit({ at: deps.now(), actorId, action: 'user.limits', resourceType: 'user', resourceId: targetId, outcome: 'success', metadata: { quotaBytes: quotaBytes.toString(), maxFiles } });
  return { ok: true, value: null };
}

export async function setUserStatus(deps: Deps, actorId: string, targetId: string, status: 'active' | 'disabled'): Promise<Result<null>> {
  const actor = await activeActor(deps, actorId);
  const target = await deps.repo.getUser(targetId);
  if (actor === undefined) return fail('unauthorized');
  if (target === undefined || !canManageUser(actor, target, 'disable')) return fail('not_found');
  await deps.repo.updateUser({ ...target, status });
  if (status === 'disabled') await deps.repo.revokeUserSessions(targetId, null, deps.now()); // access ends immediately
  await deps.repo.audit({ at: deps.now(), actorId, action: status === 'disabled' ? 'user.disable' : 'user.enable', resourceType: 'user', resourceId: targetId, outcome: 'success' });
  return { ok: true, value: null };
}

export async function resetPassword(deps: Deps, actorId: string, targetId: string): Promise<Result<{ temporaryPassword: string }>> {
  const actor = await activeActor(deps, actorId);
  const target = await deps.repo.getUser(targetId);
  if (actor === undefined) return fail('unauthorized');
  if (target === undefined || target.id === actor.id || !canManageUser(actor, target, 'edit')) return fail('not_found');
  const password = temporaryPassword();
  await deps.repo.updateUser({ ...target, passwordHash: await hashPassword(password), mustChangePassword: true, failedLoginCount: 0, lockedUntil: null });
  await deps.repo.revokeUserSessions(targetId, null, deps.now());
  await deps.repo.audit({ at: deps.now(), actorId, action: 'user.password_reset', resourceType: 'user', resourceId: targetId, outcome: 'success' });
  return { ok: true, value: { temporaryPassword: password } };
}

export async function changeOwnPassword(deps: Deps, actorId: string, currentSessionId: string, current: string, next: string): Promise<Result<null>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined || actor.passwordHash === null) return fail('unauthorized');
  if (!(await verifyPassword(current, actor.passwordHash))) {
    await deps.repo.audit({ at: deps.now(), actorId, action: 'password.change', outcome: 'denied', metadata: { reason: 'wrong_current' } });
    return fail('wrong_current_password');
  }
  const issues = checkPasswordPolicy(next, actor.email);
  if (issues.length > 0) return fail('weak_password', issues.map((i) => ({ field: 'new_password', code: i === 'too_long' ? 'too_long' : 'invalid' })));
  if (await verifyPassword(next, actor.passwordHash)) return fail('same_password');
  await deps.repo.updateUser({ ...actor, passwordHash: await hashPassword(next), mustChangePassword: false });
  await deps.repo.revokeUserSessions(actorId, currentSessionId, deps.now()); // other devices must sign in again
  await deps.repo.audit({ at: deps.now(), actorId, action: 'password.change', outcome: 'success' });
  return { ok: true, value: null };
}

export async function listOrgUnits(deps: Deps, actorId: string): Promise<Result<OrgUnitRecord[]>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  return { ok: true, value: await deps.repo.listOrgUnits() };
}

export async function createOrgUnit(deps: Deps, actorId: string, name: string, parentId: string | null = null): Promise<Result<{ id: string }>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  if (actor.role !== 'super_admin') return fail('forbidden');
  const clean = name.normalize('NFC').trim();
  if (clean === '' || clean.length > 200) return fail('validation', [{ field: 'name', code: 'invalid' }]);
  const units = await deps.repo.listOrgUnits();
  if (units.some((o) => o.name.toLocaleLowerCase() === clean.toLocaleLowerCase() && o.parentId === parentId)) return fail('name_taken');
  if (parentId !== null && !units.some((o) => o.id === parentId)) return fail('parent_not_found');
  const id = deps.newId();
  await deps.repo.insertOrgUnit({ id, name: clean, parentId });
  await deps.repo.audit({ at: deps.now(), actorId, action: 'org_unit.create', resourceType: 'org_unit', resourceId: id, outcome: 'success' });
  return { ok: true, value: { id } };
}

export async function listQuotaProfiles(deps: Deps, actorId: string): Promise<Result<QuotaProfileRecord[]>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  return { ok: true, value: await deps.repo.listQuotaProfiles() };
}

export async function saveQuotaProfile(deps: Deps, actorId: string, p: QuotaProfileRecord): Promise<Result<null>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  if (actor.role !== 'super_admin') return fail('forbidden');
  if (p.name.trim() === '' || p.quotaBytes <= 0n || p.maxFiles < 1) return fail('validation', [{ field: 'profile', code: 'invalid' }]);
  await deps.repo.upsertQuotaProfile({ ...p, name: p.name.trim() });
  return { ok: true, value: null };
}


/** Reassign a user to a valid direct manager. Only the super administrator may move accounts across branches. */
export async function reassignUserManager(deps: Deps, actorId: string, targetId: string, managerId: string): Promise<Result<null>> {
  const actor = await activeActor(deps, actorId);
  const target = await deps.repo.getUser(targetId);
  const manager = await deps.repo.getUser(managerId);
  if (actor === undefined) return fail('unauthorized');
  if (actor.role !== 'super_admin') return fail('forbidden');
  if (target === undefined || target.role === 'super_admin' || target.id === actor.id) return fail('not_found');
  if (manager === undefined || manager.status !== 'active' || manager.role === 'user' || manager.id === target.id || (manager.orgUnitId ?? manager.orgUnit) !== (target.orgUnitId ?? target.orgUnit)) return fail('invalid_manager');
  if (target.role === 'region_manager' && manager.role !== 'super_admin') return fail('invalid_manager');
  if (target.role === 'user' && manager.role !== 'region_manager' && manager.role !== 'super_admin') return fail('invalid_manager');
  if (target.managedBy === manager.id) return { ok: true, value: null };
  await deps.repo.updateUser({ ...target, managedBy: manager.id });
  await deps.repo.audit({ at: deps.now(), actorId, action: 'user.manager.reassign', resourceType: 'user', resourceId: target.id, outcome: 'success', metadata: { previousManagerId: target.managedBy, newManagerId: manager.id } });
  return { ok: true, value: null };
}

export async function revokeManagedUserSessions(deps: Deps, actorId: string, targetId: string): Promise<Result<null>> {
  const actor = await activeActor(deps, actorId);
  const target = await deps.repo.getUser(targetId);
  if (actor === undefined) return fail('unauthorized');
  if (target === undefined || target.id === actor.id || !canManageUser(actor, target, 'edit')) return fail('not_found');
  await deps.repo.revokeUserSessions(target.id, null, deps.now());
  await deps.repo.audit({ at: deps.now(), actorId, action: 'user.sessions.revoke_all', resourceType: 'user', resourceId: target.id, outcome: 'success' });
  return { ok: true, value: null };
}


export interface GroupWithMembers extends GroupRecord { memberIds: string[]; }

export async function listOrganizationGroups(deps: Deps, actorId: string): Promise<Result<GroupWithMembers[]>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  const groups = await deps.repo.listGroups(actor.orgUnitId ?? actor.orgUnit);
  const value: GroupWithMembers[] = [];
  for (const group of groups) value.push({ ...group, memberIds: await deps.repo.listGroupMemberIds(group.id) });
  return { ok: true, value };
}

export async function createOrganizationGroup(deps: Deps, actorId: string, name: string, memberIds: string[]): Promise<Result<{ groupId: string }>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  if (actor.role === 'user') return fail('forbidden');
  const clean = name.normalize('NFC').trim();
  if (!clean || clean.length > 120) return fail('validation', [{ field: 'name', code: 'invalid' }]);
  const existing = await deps.repo.listGroups(actor.orgUnit);
  if (existing.some((g) => g.name.toLocaleLowerCase() === clean.toLocaleLowerCase())) return fail('name_taken');
  const uniqueIds = [...new Set(memberIds)];
  for (const id of uniqueIds) {
    const member = await deps.repo.getUser(id);
    if (member === undefined || !canManageUser(actor, member, 'edit') || (member.orgUnitId ?? member.orgUnit) !== (actor.orgUnitId ?? actor.orgUnit)) return fail('invalid_member');
  }
  const group: GroupRecord = { id: deps.newId(), name: clean, orgUnit: actor.orgUnit, ...(actor.orgUnitId ? { orgUnitId: actor.orgUnitId } : {}) };
  await deps.repo.insertGroup(group);
  await deps.repo.setGroupMembers(group.id, uniqueIds);
  await deps.repo.audit({ at: deps.now(), actorId, action: 'group.create', resourceType: 'group', resourceId: group.id, outcome: 'success', metadata: { name: clean, members: uniqueIds.length } });
  return { ok: true, value: { groupId: group.id } };
}

export async function updateOrganizationGroupMembers(deps: Deps, actorId: string, groupId: string, memberIds: string[]): Promise<Result<null>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  if (actor.role === 'user') return fail('forbidden');
  const group = (await deps.repo.listGroups(actor.orgUnit)).find((g) => g.id === groupId);
  if (group === undefined) return fail('not_found');
  const uniqueIds = [...new Set(memberIds)];
  for (const id of uniqueIds) {
    const member = await deps.repo.getUser(id);
    if (member === undefined || !canManageUser(actor, member, 'edit') || (member.orgUnitId ?? member.orgUnit) !== (actor.orgUnitId ?? actor.orgUnit)) return fail('invalid_member');
  }
  const before = await deps.repo.listGroupMemberIds(groupId);
  await deps.repo.setGroupMembers(groupId, uniqueIds);
  await deps.repo.audit({ at: deps.now(), actorId, action: 'group.members.update', resourceType: 'group', resourceId: groupId, outcome: 'success', metadata: { before: before.length, after: uniqueIds.length } });
  return { ok: true, value: null };
}


export async function listManagedUserSessions(deps: Deps, actorId: string, targetId: string): Promise<Result<import('./ports.ts').SessionRecord[]>> {
  const actor = await activeActor(deps, actorId);
  const target = await deps.repo.getUser(targetId);
  if (actor === undefined) return fail('unauthorized');
  if (target === undefined || target.id === actor.id || !canManageUser(actor, target, 'edit')) return fail('not_found');
  return { ok: true, value: await deps.repo.listSessions(targetId) };
}

export async function revokeManagedUserSession(deps: Deps, actorId: string, targetId: string, sessionId: string): Promise<Result<null>> {
  const actor = await activeActor(deps, actorId);
  const target = await deps.repo.getUser(targetId);
  if (actor === undefined) return fail('unauthorized');
  if (target === undefined || target.id === actor.id || !canManageUser(actor, target, 'edit')) return fail('not_found');
  const session = await deps.repo.getSession(sessionId);
  if (session === undefined || session.userId !== targetId) return fail('not_found');
  if (session.revokedAt === null) await deps.repo.revokeSession(sessionId, deps.now());
  await deps.repo.audit({ at: deps.now(), actorId, action: 'user.session.revoke', resourceType: 'session', resourceId: sessionId, outcome: 'success', metadata: { userId: targetId } });
  return { ok: true, value: null };
}


const CUSTOMIZABLE_PERMISSIONS: ReadonlySet<string> = new Set(['VIEW','DOWNLOAD','UPLOAD','EDIT_METADATA','DELETE','SHARE','MANAGE_VERSIONS','MANAGE_ACL']);

export async function listCustomRoleProfiles(deps: Deps, actorId: string): Promise<Result<CustomRoleRecord[]>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  if (actor.role === 'user') return fail('forbidden');
  return { ok: true, value: await deps.repo.listCustomRoles(actor.orgUnitId ?? actor.orgUnit) };
}

export async function createCustomRoleProfile(
  deps: Deps, actorId: string, name: string, baseRole: string, permissions: string[], denyPermissions: string[] = [],
): Promise<Result<{ roleId: string }>> {
  const actor = await activeActor(deps, actorId);
  if (actor === undefined) return fail('unauthorized');
  if (actor.role === 'user') return fail('forbidden');
  const orgUnitId = actor.orgUnitId ?? actor.orgUnit;
  const clean = name.normalize('NFC').trim();
  if (!clean || clean.length > 100) return fail('validation', [{ field: 'name', code: 'invalid' }]);
  if (baseRole !== 'user' && baseRole !== 'region_manager') return fail('invalid_base_role');
  if (actor.role === 'region_manager' && baseRole !== 'user') return fail('forbidden');
  const perms = [...new Set(permissions)] as ContentPermission[];
  const denies = [...new Set(denyPermissions)] as ContentPermission[];
  if (perms.some((p) => !CUSTOMIZABLE_PERMISSIONS.has(p)) || denies.some((p) => !CUSTOMIZABLE_PERMISSIONS.has(p))) return fail('invalid_permissions');
  if (perms.some((p) => denies.includes(p))) return fail('conflicting_permissions');
  const existing = await deps.repo.listCustomRoles(orgUnitId);
  if (existing.some((r) => r.name.toLocaleLowerCase() === clean.toLocaleLowerCase())) return fail('name_taken');
  const role: CustomRoleRecord = { id: deps.newId(), name: clean, orgUnitId, baseRole, permissions: perms, denyPermissions: denies };
  await deps.repo.insertCustomRole(role, actorId);
  await deps.repo.audit({ at: deps.now(), actorId, action: 'role.custom.create', resourceType: 'custom_role', resourceId: role.id, outcome: 'success', metadata: { name: clean, baseRole, permissions: perms.join(','), denyPermissions: denies.join(',') } });
  return { ok: true, value: { roleId: role.id } };
}

export async function assignCustomRoleProfile(deps: Deps, actorId: string, targetId: string, roleId: string | null): Promise<Result<null>> {
  const actor = await activeActor(deps, actorId);
  const target = await deps.repo.getUser(targetId);
  if (actor === undefined) return fail('unauthorized');
  if (target === undefined || target.role === 'super_admin' || !canManageUser(actor, target, 'edit')) return fail('not_found');
  if (roleId !== null) {
    const actorUnitId = actor.orgUnitId ?? actor.orgUnit;
    const targetUnitId = target.orgUnitId ?? target.orgUnit;
    const role = (await deps.repo.listCustomRoles(actorUnitId)).find((r) => r.id === roleId);
    if (role === undefined || role.baseRole !== target.role || targetUnitId !== actorUnitId) return fail('invalid_custom_role');
  }
  await deps.repo.assignCustomRole(targetId, roleId, actorId);
  await deps.repo.audit({ at: deps.now(), actorId, action: 'user.custom_role.assign', resourceType: 'user', resourceId: targetId, outcome: 'success', metadata: { roleId } });
  return { ok: true, value: null };
}
