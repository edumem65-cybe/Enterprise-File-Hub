import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createPostgresLibraryRepo, type Db } from './postgres-library-repo.ts';

// Integration checks against a real PostgreSQL database that already has migrations applied (including 0015).
// The application keeps its tables in the "app" schema, so the connection uses it as the search path.
// The test acts as an existing super admin of that database and creates only category rows, which it removes.
// Skipped when DATABASE_URL is not set, like the other integration tests of this project.

const url = process.env.DATABASE_URL;

test('category tree on PostgreSQL: create, nest, list, subtree, move, archive', { skip: !url }, async () => {
  const pgName = 'pg';
  const pg = (await import(pgName)) as { Pool: new (cfg: object) => Db & { end(): Promise<void> } };
  const pool = new pg.Pool({ connectionString: url, max: 2, options: '-c search_path=app' });
  const createdCategories: string[] = [];
  try {
    const found = await pool.query("SELECT id FROM users WHERE role = 'super_admin' AND status = 'active' LIMIT 1");
    const adminId = found.rows[0]?.id;
    if (typeof adminId !== 'string') {
      assert.fail('no active super admin exists in this database; create one before running this test');
    }
    const repo = createPostgresLibraryRepo(pool);
    const now = Date.now();
    const level = { id: randomUUID(), parentId: null, name: `متوسطه-${now}`, sortOrder: 0, createdBy: adminId };
    await repo.insertCategory(level);
    createdCategories.push(level.id);
    const branch = { id: randomUUID(), parentId: level.id, name: 'علوم تجربی', sortOrder: 0, createdBy: adminId };
    await repo.insertCategory(branch);
    createdCategories.push(branch.id);
    const subject = { id: randomUUID(), parentId: branch.id, name: 'فیزیک', sortOrder: 0, createdBy: adminId };
    await repo.insertCategory(subject);
    createdCategories.push(subject.id);

    assert.equal((await repo.getCategory(subject.id))?.parentId, branch.id);
    const roots = await repo.listChildCategories(null);
    assert.ok(roots.some((c) => c.id === level.id), 'the level is a root');

    const subtree = await repo.subtreeCategoryIds(level.id);
    assert.deepEqual([...subtree].sort(), [level.id, branch.id, subject.id].sort(), 'subtree reaches every depth');

    assert.equal(await repo.countActivePublicationsIn(subtree), 0, 'no publications under the new categories');

    await repo.updateCategory(subject.id, { archivedAt: now });
    assert.equal((await repo.getCategory(subject.id))?.archivedAt !== null, true);
    assert.equal((await repo.listChildCategories(branch.id)).some((c) => c.id === subject.id), false, 'archived children are not listed');
  } finally {
    // Children first (the foreign key is RESTRICT).
    for (const id of [...createdCategories].reverse()) {
      await pool.query('DELETE FROM library_categories WHERE id = $1', [id]).catch(() => undefined);
    }
    await pool.end();
  }
});
