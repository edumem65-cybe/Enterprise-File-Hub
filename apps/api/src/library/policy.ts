// Visibility, security confirmation and statistics rules for the public library.
// Pure functions: no database, no HTTP. Every route and every dashboard query must go through these rules.

export type Role = 'user' | 'region_manager' | 'super_admin';

export type Viewer = { id: string; role: Role };

// The publisher and who created the publisher's account. For a super admin account createdBy is null.
export type Publisher = { id: string; createdBy: string | null };

export type Publication = {
  id: string;
  publisher: Publisher;
  status: 'pending' | 'approved' | 'rejected';
  unpublishedAt: number | null;
};

// Who can see a publication in a list, the dashboard, or the statistics.
// - super admin: every publication
// - region manager: publications made by users the manager created, and their own
// - user: only their own publications
export function canSeePublication(viewer: Viewer, pub: Publication): boolean {
  if (viewer.role === 'super_admin') return true;
  if (pub.publisher.id === viewer.id) return true;
  if (viewer.role === 'region_manager') return pub.publisher.createdBy === viewer.id;
  return false;
}

// Public library visibility: confirmed (approved) and still active. Everyone who opens the library sees these.
export function isPubliclyVisible(pub: Publication): boolean {
  return pub.status === 'approved' && pub.unpublishedAt === null;
}

// Security confirmation of a publication belongs to the owner only.
// The owner confirms their own publication (re-authenticated in the UI), and nobody else can confirm it.
// Managers and super admins do not confirm other people's publications; they see them and may withdraw them.
export function canConfirmPublication(viewer: Viewer, pub: Publication): boolean {
  return pub.status === 'pending' && pub.publisher.id === viewer.id;
}

// Editing the category and withdrawing from the public library:
// the publisher, a super admin, or the region manager who created the publisher. Not after withdrawal.
export function canManagePublication(viewer: Viewer, pub: Publication): boolean {
  if (pub.unpublishedAt !== null) return false;
  if (viewer.role === 'super_admin') return true;
  if (pub.publisher.id === viewer.id) return true;
  if (viewer.role === 'region_manager') return pub.publisher.createdBy === viewer.id;
  return false;
}

// Every new publication waits for the owner's own confirmation, including the super admin's.
export function initialStatus(): 'pending' {
  return 'pending';
}

// Scope of the statistics (downloads and views). Same rule as the lists.
export function statsScope(viewer: Viewer, pubs: Publication[]): Publication[] {
  return pubs.filter((p) => canSeePublication(viewer, p));
}

// Download eligibility is checked again at transfer time (scan verdict and file state are checked by the caller).
export function publicDownloadAllowed(pub: Publication, versionIsClean: boolean, fileIsActive: boolean): boolean {
  return isPubliclyVisible(pub) && versionIsClean && fileIsActive;
}
