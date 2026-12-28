// Visibility, security confirmation and management rules for the public library.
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

// Security confirmation is the same at every level: whoever can see a pending publication can confirm it.
// - the owner confirms their own publication
// - a region manager confirms publications of the users they created
// - the super admin confirms any pending publication
// A confirmation is re-authenticated in the UI (the password is asked again).
export function canConfirmPublication(viewer: Viewer, pub: Publication): boolean {
  return pub.status === 'pending' && canSeePublication(viewer, pub);
}

// Full management of a visible publication: change the category, withdraw it, or confirm it.
// Same scope as visibility: owner, super admin (all), region manager (users they created). Not after withdrawal.
export function canManagePublication(viewer: Viewer, pub: Publication): boolean {
  if (pub.unpublishedAt !== null) return false;
  return canSeePublication(viewer, pub);
}

// Every new publication waits for a confirmation, including the super admin's own.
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
