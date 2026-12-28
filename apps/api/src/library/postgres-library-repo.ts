import type { CategoryRecord, EventRecord, LibraryRepo, PublicationRecord, TargetRecord } from './ports.ts';

// PostgreSQL adapter for the public library. Implements the same contract as the in-memory repository used by the tests.
// Only the connection is injected (a pg Pool satisfies Db), so the adapter stays free of framework code.

export type Db = {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
};

const ms = (v: unknown): number | null => (v === null || v === undefined ? null : new Date(v as string | Date).getTime());
const str = (v: unknown): string => String(v);

function toCategory(r: Record<string, unknown>): CategoryRecord {
  return {
    id: str(r.id),
    parentId: r.parent_id === null || r.parent_id === undefined ? null : str(r.parent_id),
    name: str(r.name),
    sortOrder: Number(r.sort_order),
    archivedAt: ms(r.archived_at),
  };
}

// Publications carry their target in either file_id or folder_id. The publisher's creator comes from users.created_by.
function toPublication(r: Record<string, unknown>): PublicationRecord {
  const isFile = r.file_id !== null && r.file_id !== undefined;
  return {
    id: str(r.id),
    categoryId: str(r.category_id),
    targetKind: isFile ? 'file' : 'folder',
    targetId: str(isFile ? r.file_id : r.folder_id),
    publisherId: str(r.published_by),
    publisherCreatedBy: r.publisher_created_by === null || r.publisher_created_by === undefined ? null : str(r.publisher_created_by),
    versionId: r.version_id === null || r.version_id === undefined ? null : str(r.version_id),
    status: r.status as PublicationRecord['status'],
    publishedAt: ms(r.published_at) as number,
    confirmedAt: ms(r.confirmed_at),
    unpublishedAt: ms(r.unpublished_at),
  };
}

const PUBLICATION_SELECT = `
  SELECT p.id, p.category_id, p.file_id, p.folder_id, p.version_id, p.published_by, p.published_at,
         p.status, p.confirmed_at, p.unpublished_at, u.created_by AS publisher_created_by
    FROM library_publications p
    JOIN users u ON u.id = p.published_by`;

export function createPostgresLibraryRepo(db: Db): LibraryRepo {
  return {
    async getCategory(id) {
      const r = await db.query('SELECT id, parent_id, name, sort_order, archived_at FROM library_categories WHERE id = $1', [id]);
      return r.rows[0] ? toCategory(r.rows[0]) : undefined;
    },

    async listChildCategories(parentId) {
      const r = await db.query(
        'SELECT id, parent_id, name, sort_order, archived_at FROM library_categories WHERE parent_id IS NOT DISTINCT FROM $1 AND archived_at IS NULL ORDER BY sort_order, name',
        [parentId],
      );
      return r.rows.map(toCategory);
    },

    async insertCategory(c) {
      await db.query(
        'INSERT INTO library_categories (id, parent_id, name, sort_order, created_by) VALUES ($1, $2, $3, $4, $5)',
        [c.id, c.parentId, c.name, c.sortOrder, c.createdBy],
      );
      return { id: c.id, parentId: c.parentId, name: c.name, sortOrder: c.sortOrder, archivedAt: null };
    },

    async updateCategory(id, patch) {
      const sets: string[] = [];
      const params: unknown[] = [];
      const add = (column: string, value: unknown) => { params.push(value); sets.push(`${column} = $${params.length}`); };
      if (patch.name !== undefined) add('name', patch.name);
      if (patch.sortOrder !== undefined) add('sort_order', patch.sortOrder);
      if (patch.parentId !== undefined) add('parent_id', patch.parentId);
      if (patch.archivedAt !== undefined) {
        params.push(patch.archivedAt === null ? null : new Date(patch.archivedAt).toISOString());
        sets.push(`archived_at = $${params.length}`);
      }
      if (sets.length === 0) return;
      params.push(id);
      await db.query(`UPDATE library_categories SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
    },

    async subtreeCategoryIds(id) {
      const r = await db.query(
        `WITH RECURSIVE tree AS (
           SELECT id FROM library_categories WHERE id = $1
           UNION ALL
           SELECT c.id FROM library_categories c JOIN tree t ON c.parent_id = t.id
         ) SELECT id FROM tree`,
        [id],
      );
      return r.rows.map((x) => str(x.id));
    },

    async countActivePublicationsIn(categoryIds) {
      if (categoryIds.length === 0) return 0;
      const r = await db.query(
        'SELECT count(*)::int AS n FROM library_publications WHERE unpublished_at IS NULL AND category_id = ANY($1::uuid[])',
        [categoryIds],
      );
      return Number(r.rows[0]?.n ?? 0);
    },

    // A file counts as clean only when it is active and its current version has the clean verdict.
    async getTarget(kind, id) {
      if (kind === 'file') {
        const r = await db.query(
          `SELECT f.id, f.owner_id, u.created_by AS owner_created_by, f.status, f.current_version_id, v.scan_state
             FROM files f
             JOIN users u ON u.id = f.owner_id
             LEFT JOIN file_versions v ON v.id = f.current_version_id
            WHERE f.id = $1`,
          [id],
        );
        const row = r.rows[0];
        if (!row) return undefined;
        const clean = row.status === 'active' && row.scan_state === 'clean' && row.current_version_id !== null;
        const target: TargetRecord = {
          kind: 'file',
          id: str(row.id),
          ownerId: str(row.owner_id),
          ownerCreatedBy: row.owner_created_by === null ? null : str(row.owner_created_by),
          cleanVersionId: clean ? str(row.current_version_id) : null,
        };
        return target;
      }
      const r = await db.query(
        `SELECT f.id, f.owner_id, u.created_by AS owner_created_by
           FROM folders f
           JOIN users u ON u.id = f.owner_id
          WHERE f.id = $1 AND f.deleted_at IS NULL`,
        [id],
      );
      const row = r.rows[0];
      if (!row) return undefined;
      return {
        kind: 'folder',
        id: str(row.id),
        ownerId: str(row.owner_id),
        ownerCreatedBy: row.owner_created_by === null ? null : str(row.owner_created_by),
        cleanVersionId: null,
      };
    },

    async getPublication(id) {
      const r = await db.query(`${PUBLICATION_SELECT} WHERE p.id = $1`, [id]);
      return r.rows[0] ? toPublication(r.rows[0]) : undefined;
    },

    async insertPublication(p) {
      await db.query(
        `INSERT INTO library_publications
           (id, category_id, file_id, folder_id, version_id, published_by, published_at, status)
         VALUES ($1, $2,
                 CASE WHEN $3 = 'file' THEN $4::uuid END,
                 CASE WHEN $3 = 'folder' THEN $4::uuid END,
                 $5::uuid, $6, to_timestamp($7::bigint / 1000.0), $8)`,
        [p.id, p.categoryId, p.targetKind, p.targetId, p.versionId, p.publisherId, p.publishedAt, p.status],
      );
      const created = await this.getPublication(p.id);
      if (!created) throw new Error('library publication vanished after insert');
      return created;
    },

    async updatePublication(id, patch) {
      const sets: string[] = [];
      const params: unknown[] = [];
      const add = (sql: string, value: unknown) => { params.push(value); sets.push(sql.replace('?', `$${params.length}`)); };
      if (patch.categoryId !== undefined) add('category_id = ?', patch.categoryId);
      if (patch.status !== undefined) add('status = ?', patch.status);
      if (patch.confirmedAt !== undefined) add('confirmed_at = to_timestamp(? / 1000.0)', patch.confirmedAt);
      if (patch.unpublishedAt !== undefined) add('unpublished_at = to_timestamp(? / 1000.0)', patch.unpublishedAt);
      if (sets.length === 0) return;
      params.push(id);
      await db.query(`UPDATE library_publications SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
    },

    async listPublications() {
      const r = await db.query(`${PUBLICATION_SELECT} ORDER BY p.published_at DESC`);
      return r.rows.map(toPublication);
    },

    async recordEvent(e) {
      await db.query('INSERT INTO library_events (publication_id, kind) VALUES ($1, $2)', [e.publicationId, e.kind]);
    },

    async listEvents(from, to) {
      const r = await db.query(
        `SELECT publication_id, kind, occurred_at FROM library_events
          WHERE occurred_at BETWEEN to_timestamp($1::bigint / 1000.0) AND to_timestamp($2::bigint / 1000.0)`,
        [from, to],
      );
      return r.rows.map((x): EventRecord => ({ publicationId: str(x.publication_id), kind: x.kind as EventRecord['kind'], at: ms(x.occurred_at) as number }));
    },
  };
}
