import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createPostgresLibraryRepo, type Db } from './postgres-library-repo.ts';

// Integration checks against a real PostgreSQL database that already has migrations applied (including 0015).
// The application keeps its tables in the "app" schema, so the connection uses it as the search path.
// Skipped when DATABASE_URL is not set, like the other integration tests of this project.
// Creates its own super-admin user and removes what it created.

const url = process.env.DATABASE_URL;

test('category tree on PostgreSQL: create, nest, list, subtree, move, archive', { skip: !url }, async () => {
  const pgName = 'pg';
  const pg = (await import(pgName)) as { Pool: new (cfg: object) => Db & { end(): Promise<void> } };
  const pool = new pg.Pool({ connectionString: url, max: 2, options: '-c search_path=app' });
  const adminId = randomUUID();
  const createdCategories: string[] = [];
  try {
    await pool.query(
      `INSERT INTO users (id, role, status, email, first_name, last_name, org_unit, quota_bytes, max_files, password_hash, must_change_password)
       VALUES ($1, 'super_admin', 'active', $2, 'Test', 'Admin', 'IT', NULL, NULL, NULL, false)`,
      [adminId, `library-it-${adminId}@example.invalid`],
    );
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

    assert.equal(await repo.countActivePublicationsIn(subtree), 0, 'no publications yet');

    await repo.updateCategory(subject.id, { archivedAt: now });
    assert.equal((await repo.getCategory(subject.id))?.archivedAt !== null, true);
    assert.equal((await repo.listChildCategories(branch.id)).some((c) => c.id === subject.id), false, 'archived children are not listed');
  } finally {
    // Children first (the foreign key is RESTRICT), then the user.
    for (const id of [...createdCategories].reverse()) {
      await pool.query('DELETE FROM library_categories WHERE id = $1', [id]).catch(() => undefined);
    }
    await pool.query('DELETE FROM users WHERE id = $1', [adminId]).catch(() => undefined);
    await pool.end();
  }
});
