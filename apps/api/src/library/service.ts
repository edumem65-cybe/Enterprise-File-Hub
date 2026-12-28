import type { Viewer } from './policy.ts';
import { canConfirmPublication, canManagePublication, canSeePublication, initialStatus, isPubliclyVisible, type Publication } from './policy.ts';
import type { CategoryRecord, EventRecord, LibraryRepo, PublicationRecord } from './ports.ts';

// Application rules for the public library. Every decision goes through policy.ts; this file only sequences the steps.
// Written for Node's type-stripping mode: no constructor parameter properties, no enums.

export class LibraryError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = 'LibraryError';
    this.code = code;
  }
}

const toPolicy = (p: PublicationRecord): Publication => ({
  id: p.id,
  publisher: { id: p.publisherId, createdBy: p.publisherCreatedBy },
  status: p.status,
  unpublishedAt: p.unpublishedAt,
});

export function createLibraryService(repo: LibraryRepo, now: () => number) {
  const requireSuperAdmin = (actor: Viewer) => {
    if (actor.role !== 'super_admin') throw new LibraryError('forbidden');
  };

  const loadPublication = async (id: string): Promise<PublicationRecord> => {
    const p = await repo.getPublication(id);
    if (!p) throw new LibraryError('not_found');
    return p;
  };

  const requireActiveCategory = async (id: string): Promise<CategoryRecord> => {
    const c = await repo.getCategory(id);
    if (!c || c.archivedAt !== null) throw new LibraryError('category_not_found');
    return c;
  };

  return {
    // ---- categories (super admin only) ----

    async createCategory(actor: Viewer, input: { parentId: string | null; name: string; sortOrder?: number }): Promise<CategoryRecord> {
      requireSuperAdmin(actor);
      const name = input.name.trim();
      if (name.length < 2 || name.length > 120) throw new LibraryError('invalid_name');
      if (input.parentId !== null) await requireActiveCategory(input.parentId);
      const siblings = await repo.listChildCategories(input.parentId);
      if (siblings.some((s) => s.name === name)) throw new LibraryError('name_taken');
      const id = crypto.randomUUID();
      return repo.insertCategory({
        id,
        parentId: input.parentId,
        name,
        sortOrder: input.sortOrder ?? siblings.length,
        createdBy: actor.id,
      });
    },

    // Moving a category under one of its own descendants would create a cycle; that is refused.
    async moveCategory(actor: Viewer, id: string, newParentId: string | null): Promise<void> {
      requireSuperAdmin(actor);
      const c = await requireActiveCategory(id);
      if (newParentId !== null) {
        await requireActiveCategory(newParentId);
        const subtree = await repo.subtreeCategoryIds(id);
        if (subtree.includes(newParentId)) throw new LibraryError('cycle');
      }
      if (c.parentId === newParentId) return;
      const siblings = await repo.listChildCategories(newParentId);
      if (siblings.some((s) => s.name === c.name)) throw new LibraryError('name_taken');
      await repo.updateCategory(id, { parentId: newParentId });
    },

    // A category can be archived only when it has no active child categories and no active publication in its subtree.
    async archiveCategory(actor: Viewer, id: string): Promise<void> {
      requireSuperAdmin(actor);
      await requireActiveCategory(id);
      if ((await repo.listChildCategories(id)).length > 0) throw new LibraryError('has_children');
      const subtree = await repo.subtreeCategoryIds(id);
      if ((await repo.countActivePublicationsIn(subtree)) > 0) throw new LibraryError('in_use');
      await repo.updateCategory(id, { archivedAt: now() });
    },

    // Children of a category (or the roots when parentId is null). Archived categories are not listed.
    async listChildren(parentId: string | null): Promise<CategoryRecord[]> {
      if (parentId !== null) await requireActiveCategory(parentId);
      return repo.listChildCategories(parentId);
    },

    // ---- publications ----

    // The owner, a manager who created the owner, or the super admin may publish the target.
    // A file must be clean and active at publish time; a folder publishes its clean files as they are.
    async publish(actor: Viewer, input: { targetKind: 'file' | 'folder'; targetId: string; categoryId: string }): Promise<PublicationRecord> {
      await requireActiveCategory(input.categoryId);
      const target = await repo.getTarget(input.targetKind, input.targetId);
      if (!target) throw new LibraryError('target_not_found');
      const allowed =
        actor.role === 'super_admin' ||
        target.ownerId === actor.id ||
        (actor.role === 'region_manager' && target.ownerCreatedBy === actor.id);
      if (!allowed) throw new LibraryError('forbidden');
      if (target.kind === 'file' && target.cleanVersionId === null) throw new LibraryError('not_clean');
      const existing = (await repo.listPublications()).find(
        (p) => p.unpublishedAt === null && p.targetKind === input.targetKind && p.targetId === input.targetId,
      );
      if (existing) throw new LibraryError('already_published');
      return repo.insertPublication({
        id: crypto.randomUUID(),
        categoryId: input.categoryId,
        targetKind: input.targetKind,
        targetId: input.targetId,
        publisherId: target.ownerId,
        publisherCreatedBy: target.ownerCreatedBy,
        versionId: target.cleanVersionId,
        status: initialStatus(),
        publishedAt: now(),
      });
    },

    // Security confirmation, at every level for the publications that level can see.
    async confirm(actor: Viewer, id: string): Promise<void> {
      const p = await loadPublication(id);
      if (!canConfirmPublication(actor, toPolicy(p))) throw new LibraryError('forbidden');
      await repo.updatePublication(id, { status: 'approved', confirmedAt: now() });
    },

    async retarget(actor: Viewer, id: string, categoryId: string): Promise<void> {
      const p = await loadPublication(id);
      if (!canManagePublication(actor, toPolicy(p))) throw new LibraryError('forbidden');
      await requireActiveCategory(categoryId);
      await repo.updatePublication(id, { categoryId });
    },

    async withdraw(actor: Viewer, id: string): Promise<void> {
      const p = await loadPublication(id);
      if (!canManagePublication(actor, toPolicy(p))) throw new LibraryError('forbidden');
      await repo.updatePublication(id, { unpublishedAt: now() });
    },

    // Dashboard list: only what the viewer may see. scope narrows it further (mine, or everything visible).
    async listForDashboard(actor: Viewer, scope: 'mine' | 'all'): Promise<PublicationRecord[]> {
      const all = await repo.listPublications();
      return all.filter((p) => {
        if (!canSeePublication(actor, toPolicy(p))) return false;
        if (scope === 'mine') return p.publisherId === actor.id;
        return true;
      });
    },

    // Public library: approved and active only, for everyone.
    async listPublic(categoryId: string): Promise<PublicationRecord[]> {
      const subtree = new Set(await repo.subtreeCategoryIds(categoryId));
      return (await repo.listPublications()).filter((p) => subtree.has(p.categoryId) && isPubliclyVisible(toPolicy(p)));
    },

    // One publication for anonymous download: approved and active only, otherwise not_found.
    async getPublicPublication(id: string): Promise<PublicationRecord> {
      const p = await loadPublication(id);
      if (!isPubliclyVisible(toPolicy(p))) throw new LibraryError('not_found');
      return p;
    },

    async recordView(publicationId: string): Promise<void> {
      await this.getPublicPublication(publicationId);
      await repo.recordEvent({ publicationId, kind: 'view', at: now() });
    },

    async recordDownload(publicationId: string): Promise<void> {
      await this.getPublicPublication(publicationId);
      await repo.recordEvent({ publicationId, kind: 'download', at: now() });
    },

    // Statistics: views and downloads per publication, limited to what the viewer may see.
    async stats(actor: Viewer, from: number, to: number): Promise<{ publicationId: string; views: number; downloads: number }[]> {
      const visible = (await repo.listPublications()).filter((p) => canSeePublication(actor, toPolicy(p)));
      const ids = new Set(visible.map((p) => p.id));
      const events: EventRecord[] = (await repo.listEvents(from, to)).filter((e) => ids.has(e.publicationId));
      return visible.map((p) => ({
        publicationId: p.id,
        views: events.filter((e) => e.publicationId === p.id && e.kind === 'view').length,
        downloads: events.filter((e) => e.publicationId === p.id && e.kind === 'download').length,
      }));
    },
  };
}
