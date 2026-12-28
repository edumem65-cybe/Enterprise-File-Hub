// Visibility, approval and statistics rules for the public library.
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
// Anonymous visitors of the public library see approved, active publications only (see isPubliclyVisible).
export function canSeePublication(viewer: Viewer, pub: Publication): boolean {
  if (viewer.role === 'super_admin') return true;
  if (pub.publisher.id === viewer.id) return true;
  if (viewer.role === 'region_manager') return pub.publisher.createdBy === viewer.id;
  return false;
}

// Public library visibility: approved and still active. Everyone who opens the library sees these.
export function isPubliclyVisible(pub: Publication): boolean {
  return pub.status === 'approved' && pub.unpublishedAt === null;
}

// Approving a publication:
// - super admin may approve anything, including their own work
// - a region manager may approve publications of users they created, but never their own
// - a user never approves anything
// Users who publish from a folder start as pending; a super admin's publication is approved at once.
export function canApprove(viewer: Viewer, pub: Publication): boolean {
  if (pub.status !== 'pending') return false;
  if (viewer.role === 'super_admin') return true;
  if (viewer.role === 'region_manager') {
    return pub.publisher.createdBy === viewer.id && pub.publisher.id !== viewer.id;
  }
  return false;
}

// Editing the publication's category/target and withdrawing it from the public library:
// the publisher, a super admin, or the region manager who created the publisher.
export function canManagePublication(viewer: Viewer, pub: Publication): boolean {
  if (pub.unpublishedAt !== null) return false;
  if (viewer.role === 'super_admin') return true;
  if (pub.publisher.id === viewer.id) return true;
  if (viewer.role === 'region_manager') return pub.publisher.createdBy === viewer.id;
  return false;
}

// Initial status of a new publication: super admins publish directly; everyone else waits for approval.
export function initialStatus(viewer: Viewer): 'pending' | 'approved' {
  return viewer.role === 'super_admin' ? 'approved' : 'pending';
}

// Scope of the statistics (downloads and views). Same rule as the lists, so no one sees numbers they could not see as rows.
export function statsScope(viewer: Viewer, pubs: Publication[]): Publication[] {
  return pubs.filter((p) => canSeePublication(viewer, p));
}

// Download eligibility is checked again at transfer time (scan verdict and file state are not in this module).
export function publicDownloadAllowed(pub: Publication, versionIsClean: boolean, fileIsActive: boolean): boolean {
  return isPubliclyVisible(pub) && versionIsClean && fileIsActive;
}
