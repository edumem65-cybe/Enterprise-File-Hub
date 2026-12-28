import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLibraryService, LibraryError } from './service.ts';
import type { CategoryRecord, EventRecord, LibraryRepo, PublicationRecord, TargetRecord } from './ports.ts';
import type { Viewer } from './policy.ts';

// In-memory repository: the same contract as the PostgreSQL adapter, used to test the rules without a database.
function memoryRepo(seed: { targets?: TargetRecord[] } = {}) {
  const categories = new Map<string, CategoryRecord>();
  const publications = new Map<string, PublicationRecord>();
  const events: EventRecord[] = [];
  const targets = new Map<string, TargetRecord>((seed.targets ?? []).map((t) => [t.kind + ':' + t.id, t]));

  const children = (parentId: string | null) =>
    [...categories.values()].filter((c) => c.parentId === parentId && c.archivedAt === null);

  const subtree = (id: string): string[] => {
    const out = [id];
    for (const c of children(id)) out.push(...subtree(c.id));
    return out;
  };

  const repo: LibraryRepo = {
    async getCategory(id) { return categories.get(id); },
    async listChildCategories(parentId) { return children(parentId); },
    async insertCategory(c) { const row = { ...c, archivedAt: null }; categories.set(c.id, row); return row; },
    async updateCategory(id, patch) {
      const c = categories.get(id);
      if (c) categories.set(id, { ...c, ...patch });
    },
    async subtreeCategoryIds(id) { return subtree(id); },
    async countActivePublicationsIn(ids) {
      const set = new Set(ids);
      return [...publications.values()].filter((p) => p.unpublishedAt === null && set.has(p.categoryId)).length;
    },
    async getTarget(kind, id) { return targets.get(kind + ':' + id); },
    async getPublication(id) { return publications.get(id); },
    async insertPublication(p) { const row = { ...p, confirmedAt: null, unpublishedAt: null }; publications.set(p.id, row); return row; },
    async updatePublication(id, patch) {
      const p = publications.get(id);
      if (p) publications.set(id, { ...p, ...patch });
    },
    async listPublications() { return [...publications.values()]; },
    async recordEvent(e) { events.push(e); },
    async listEvents(from, to) { return events.filter((e) => e.at >= from && e.at <= to); },
  };
  return { repo, categories, publications, events };
}

const admin: Viewer = { id: 'A', role: 'super_admin' };
const manager: Viewer = { id: 'M', role: 'region_manager' };
const u1: Viewer = { id: 'U1', role: 'user' };
const u2: Viewer = { id: 'U2', role: 'user' };

const targets: TargetRecord[] = [
  { kind: 'file', id: 'f1', ownerId: 'U1', ownerCreatedBy: 'M', cleanVersionId: 'v1' },
  { kind: 'file', id: 'f-dirty', ownerId: 'U1', ownerCreatedBy: 'M', cleanVersionId: null },
  { kind: 'folder', id: 'd1', ownerId: 'U1', ownerCreatedBy: 'M', cleanVersionId: null },
  { kind: 'file', id: 'f2', ownerId: 'U2', ownerCreatedBy: 'M2', cleanVersionId: 'v2' },
];

function setup() {
  let clock = 1_000;
  const store = memoryRepo({ targets });
  const service = createLibraryService(store.repo, () => clock);
  return { service, store, tick: (by = 1) => { clock += by; } };
}

const codeIs = (code: string) => (e: unknown) => e instanceof LibraryError && e.code === code;

test('only the super admin creates, moves and archives categories', async () => {
  const { service } = setup();
  await assert.rejects(service.createCategory(manager, { parentId: null, name: 'متوسطه' }), codeIs('forbidden'));
  const level = await service.createCategory(admin, { parentId: null, name: 'متوسطه' });
  assert.equal(level.parentId, null);
});

test('categories nest to any depth and sibling names are unique', async () => {
  const { service } = setup();
  const level = await service.createCategory(admin, { parentId: null, name: 'متوسطه' });
  const branch = await service.createCategory(admin, { parentId: level.id, name: 'علوم تجربی' });
  const subject = await service.createCategory(admin, { parentId: branch.id, name: 'فیزیک' });
  const deeper = await service.createCategory(admin, { parentId: subject.id, name: 'مکانیک' });
  assert.equal(deeper.parentId, subject.id);
  await assert.rejects(service.createCategory(admin, { parentId: level.id, name: 'علوم تجربی' }), codeIs('name_taken'));
});

test('category names must have at least two characters', async () => {
  const { service } = setup();
  await assert.rejects(service.createCategory(admin, { parentId: null, name: 'ب' }), codeIs('invalid_name'));
});

test('moving a category under its own descendant is refused (no cycles)', async () => {
  const { service } = setup();
  const a = await service.createCategory(admin, { parentId: null, name: 'الف' });
  const b = await service.createCategory(admin, { parentId: a.id, name: 'باب' });
  await assert.rejects(service.moveCategory(admin, a.id, b.id), codeIs('cycle'));
});

test('a category with children cannot be archived; a leaf with a publication cannot be archived either', async () => {
  const { service } = setup();
  const level = await service.createCategory(admin, { parentId: null, name: 'متوسطه' });
  const subject = await service.createCategory(admin, { parentId: level.id, name: 'فیزیک' });
  await assert.rejects(service.archiveCategory(admin, level.id), codeIs('has_children'));
  await service.publish(u1, { targetKind: 'file', targetId: 'f1', categoryId: subject.id });
  await assert.rejects(service.archiveCategory(admin, subject.id), codeIs('in_use'));
});

test('a leaf category without publications can be archived', async () => {
  const { service } = setup();
  const level = await service.createCategory(admin, { parentId: null, name: 'متوسطه' });
  const subject = await service.createCategory(admin, { parentId: level.id, name: 'شیمی' });
  await service.archiveCategory(admin, subject.id);
  await assert.rejects(service.publish(u1, { targetKind: 'file', targetId: 'f1', categoryId: subject.id }), codeIs('category_not_found'));
});

test('publish: a user publishes own file; a clean version is required; a file cannot be published twice', async () => {
  const { service } = setup();
  const cat = await service.createCategory(admin, { parentId: null, name: 'فیزیک' });
  const p = await service.publish(u1, { targetKind: 'file', targetId: 'f1', categoryId: cat.id });
  assert.equal(p.status, 'pending');
  assert.equal(p.versionId, 'v1');
  await assert.rejects(service.publish(u1, { targetKind: 'file', targetId: 'f-dirty', categoryId: cat.id }), codeIs('not_clean'));
  await assert.rejects(service.publish(u1, { targetKind: 'file', targetId: 'f1', categoryId: cat.id }), codeIs('already_published'));
});

test("publish: users cannot publish someone else's file; the creator manager can; the super admin can", async () => {
  const { service } = setup();
  const cat = await service.createCategory(admin, { parentId: null, name: 'فیزیک' });
  await assert.rejects(service.publish(u2, { targetKind: 'file', targetId: 'f1', categoryId: cat.id }), codeIs('forbidden'));
  await service.publish(manager, { targetKind: 'file', targetId: 'f1', categoryId: cat.id });
  await service.publish(admin, { targetKind: 'file', targetId: 'f2', categoryId: cat.id });
});

test('publishing a folder keeps it as a single publication', async () => {
  const { service } = setup();
  const cat = await service.createCategory(admin, { parentId: null, name: 'فیزیک' });
  const p = await service.publish(u1, { targetKind: 'folder', targetId: 'd1', categoryId: cat.id });
  assert.equal(p.targetKind, 'folder');
  assert.equal(p.versionId, null);
});

test('security confirmation: owner confirms own; manager confirms users they created; nobody else', async () => {
  const { service } = setup();
  const cat = await service.createCategory(admin, { parentId: null, name: 'فیزیک' });
  const mine = await service.publish(u1, { targetKind: 'file', targetId: 'f1', categoryId: cat.id });
  await assert.rejects(service.confirm(u2, mine.id), codeIs('forbidden'));
  await service.confirm(manager, mine.id);
  const other = await service.publish(u2, { targetKind: 'file', targetId: 'f2', categoryId: cat.id });
  await assert.rejects(service.confirm(manager, other.id), codeIs('forbidden'));
  await service.confirm(admin, other.id);
});

test('only confirmed and active publications are public', async () => {
  const { service } = setup();
  const cat = await service.createCategory(admin, { parentId: null, name: 'فیزیک' });
  const p = await service.publish(u1, { targetKind: 'file', targetId: 'f1', categoryId: cat.id });
  assert.equal((await service.listPublic(cat.id)).length, 0, 'pending is not public');
  await service.confirm(u1, p.id);
  assert.equal((await service.listPublic(cat.id)).length, 1);
  await service.withdraw(u1, p.id);
  assert.equal((await service.listPublic(cat.id)).length, 0, 'withdrawn is not public');
});

test('a public list under a level includes subjects below it', async () => {
  const { service } = setup();
  const level = await service.createCategory(admin, { parentId: null, name: 'متوسطه' });
  const branch = await service.createCategory(admin, { parentId: level.id, name: 'علوم تجربی' });
  const subject = await service.createCategory(admin, { parentId: branch.id, name: 'فیزیک' });
  const p = await service.publish(u1, { targetKind: 'file', targetId: 'f1', categoryId: subject.id });
  await service.confirm(u1, p.id);
  assert.equal((await service.listPublic(level.id)).length, 1);
});

test('management: each level acts only on the publications it can see', async () => {
  const { service } = setup();
  const cat = await service.createCategory(admin, { parentId: null, name: 'فیزیک' });
  const cat2 = await service.createCategory(admin, { parentId: null, name: 'شیمی' });
  const p = await service.publish(u1, { targetKind: 'file', targetId: 'f1', categoryId: cat.id });
  await assert.rejects(service.retarget(u2, p.id, cat2.id), codeIs('forbidden'));
  await service.retarget(manager, p.id, cat2.id);
  await service.retarget(admin, p.id, cat.id);
});

test('dashboard: each role sees only what its scope allows; "mine" narrows to own publications', async () => {
  const { service } = setup();
  const cat = await service.createCategory(admin, { parentId: null, name: 'فیزیک' });
  await service.publish(u1, { targetKind: 'file', targetId: 'f1', categoryId: cat.id });
  await service.publish(u2, { targetKind: 'file', targetId: 'f2', categoryId: cat.id });
  assert.equal((await service.listForDashboard(admin, 'all')).length, 2);
  assert.equal((await service.listForDashboard(manager, 'all')).length, 1, 'manager sees users they created');
  assert.equal((await service.listForDashboard(u1, 'all')).length, 1);
  assert.equal((await service.listForDashboard(u2, 'mine')).length, 1);
  assert.equal((await service.listForDashboard(u1, 'mine')).length, 1);
});

test("statistics: counts views and downloads only within the viewer's scope", async () => {
  const { service, tick } = setup();
  const cat = await service.createCategory(admin, { parentId: null, name: 'فیزیک' });
  const p1 = await service.publish(u1, { targetKind: 'file', targetId: 'f1', categoryId: cat.id });
  const p2 = await service.publish(u2, { targetKind: 'file', targetId: 'f2', categoryId: cat.id });
  await service.confirm(u1, p1.id);
  await service.confirm(u2, p2.id);
  tick();
  await service.recordView(p1.id);
  await service.recordDownload(p1.id);
  await service.recordDownload(p2.id);
  const adminRows = await service.stats(admin, 0, 10_000);
  const userRows = await service.stats(u1, 0, 10_000);
  assert.equal(adminRows.find((r) => r.publicationId === p1.id)?.downloads, 1);
  assert.equal(adminRows.find((r) => r.publicationId === p2.id)?.downloads, 1);
  assert.equal(userRows.length, 1, 'user sees only own statistics');
  assert.equal(userRows[0]?.views, 1);
});

test('views and downloads count only for confirmed and active publications', async () => {
  const { service } = setup();
  const cat = await service.createCategory(admin, { parentId: null, name: 'فیزیک' });
  const p = await service.publish(u1, { targetKind: 'file', targetId: 'f1', categoryId: cat.id });
  await assert.rejects(service.recordDownload(p.id), codeIs('not_found'));
});
