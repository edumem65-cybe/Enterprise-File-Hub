// Data access contract for the public library. The service depends only on this interface,
// so the rules are testable without a database. The PostgreSQL adapter implements the same methods.

export type CategoryRecord = {
  id: string;
  parentId: string | null;
  name: string;
  sortOrder: number;
  archivedAt: number | null;
};

export type PublicationRecord = {
  id: string;
  categoryId: string;
  targetKind: 'file' | 'folder';
  targetId: string;
  publisherId: string;
  publisherCreatedBy: string | null;
  // The clean version pinned at publish time (files only). Folders read clean versions at transfer time.
  versionId: string | null;
  status: 'pending' | 'approved' | 'rejected';
  publishedAt: number;
  confirmedAt: number | null;
  unpublishedAt: number | null;
};

// Owner of the target and who created that owner. Used for the publish rule and for visibility of the publication.
export type TargetRecord = {
  kind: 'file' | 'folder';
  id: string;
  ownerId: string;
  ownerCreatedBy: string | null;
  // Current clean and active version of a file; null when the file is not clean or not active.
  cleanVersionId: string | null;
};

export type EventRecord = {
  publicationId: string;
  kind: 'view' | 'download';
  at: number;
};

export interface LibraryRepo {
  getCategory(id: string): Promise<CategoryRecord | undefined>;
  listChildCategories(parentId: string | null): Promise<CategoryRecord[]>;
  insertCategory(c: Omit<CategoryRecord, 'archivedAt'> & { createdBy: string }): Promise<CategoryRecord>;
  updateCategory(id: string, patch: Partial<Pick<CategoryRecord, 'name' | 'sortOrder' | 'parentId' | 'archivedAt'>>): Promise<void>;
  // The category itself and all categories below it, at any depth.
  subtreeCategoryIds(id: string): Promise<string[]>;
  countActivePublicationsIn(categoryIds: string[]): Promise<number>;

  getTarget(kind: 'file' | 'folder', id: string): Promise<TargetRecord | undefined>;

  getPublication(id: string): Promise<PublicationRecord | undefined>;
  insertPublication(p: Omit<PublicationRecord, 'confirmedAt' | 'unpublishedAt'>): Promise<PublicationRecord>;
  updatePublication(id: string, patch: Partial<Pick<PublicationRecord, 'categoryId' | 'status' | 'confirmedAt' | 'unpublishedAt'>>): Promise<void>;
  listPublications(): Promise<PublicationRecord[]>;

  recordEvent(e: EventRecord): Promise<void>;
  listEvents(from: number, to: number): Promise<EventRecord[]>;
}
