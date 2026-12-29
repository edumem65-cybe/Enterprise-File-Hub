// One dashboard, one list of sections. What a person sees depends only on their role.
// Sections are the only navigation: there are no separate pages for files or administration.
// The public library is the one exception: it is open to visitors, so it has its own address (/library).
// This file is the single source of truth for section order, labels and access.

export type Role = 'user' | 'region_manager' | 'super_admin';

export type SectionId =
  | 'files'
  | 'publications'
  | 'shared'
  | 'access-requests'
  | 'favorites'
  | 'trash'
  | 'profile'
  | 'documents'
  | 'users'
  | 'library-categories'
  | 'reports'
  | 'quarantine'
  | 'scan'
  | 'audit';

export type SectionGroup = 'کار من' | 'همکاری' | 'مدیریت' | 'سامانه';

export type Section = {
  id: SectionId;
  label: string;
  group: SectionGroup;
  // Roles that see this section. The scope inside a section (own, managed, or all) is decided by the server.
  roles: Role[];
};

const ALL: Role[] = ['user', 'region_manager', 'super_admin'];
const MANAGERS: Role[] = ['region_manager', 'super_admin'];
const SUPER: Role[] = ['super_admin'];

export const SECTIONS: Section[] = [
  { id: 'files', label: 'فایل‌های من', group: 'کار من', roles: ALL },
  { id: 'publications', label: 'انتشار عمومی', group: 'کار من', roles: ALL },
  { id: 'favorites', label: 'علاقه‌مندی‌ها و اخیر', group: 'کار من', roles: ALL },
  { id: 'trash', label: 'سطل زباله', group: 'کار من', roles: ALL },
  { id: 'shared', label: 'اشتراک‌گذاری‌شده با من', group: 'همکاری', roles: ALL },
  { id: 'access-requests', label: 'درخواست‌های دسترسی', group: 'همکاری', roles: ALL },
  { id: 'documents', label: 'اسناد', group: 'همکاری', roles: ALL },
  { id: 'users', label: 'کاربران', group: 'مدیریت', roles: MANAGERS },
  { id: 'library-categories', label: 'دسته‌بندی انتشار', group: 'مدیریت', roles: SUPER },
  { id: 'reports', label: 'داشبورد و آمار', group: 'مدیریت', roles: MANAGERS },
  { id: 'quarantine', label: 'قرنطینه', group: 'مدیریت', roles: MANAGERS },
  { id: 'scan', label: 'بررسی امنیتی', group: 'سامانه', roles: ALL },
  { id: 'audit', label: 'گزارش رویدادها', group: 'سامانه', roles: MANAGERS },
  { id: 'profile', label: 'پروفایل و سهمیه', group: 'سامانه', roles: ALL },
];

const GROUP_ORDER: SectionGroup[] = ['کار من', 'همکاری', 'مدیریت', 'سامانه'];

// Sections a role can open, in display order.
export function sectionsFor(role: Role): Section[] {
  return SECTIONS.filter((s) => s.roles.includes(role));
}

// The same sections grouped for the sidebar, in a fixed group order. Empty groups are dropped.
export function sectionGroups(role: Role): { group: SectionGroup; items: Section[] }[] {
  const allowed = sectionsFor(role);
  return GROUP_ORDER
    .map((group) => ({ group, items: allowed.filter((s) => s.group === group) }))
    .filter((g) => g.items.length > 0);
}

// Section shown when the dashboard opens without a choice.
export function defaultSection(): SectionId {
  return 'files';
}

// A section id from the address bar is used only if the role may see it; otherwise the default is shown.
export function resolveSection(role: Role, requested: string | null | undefined): SectionId {
  if (requested && SECTIONS.some((s) => s.id === requested && s.roles.includes(role))) return requested as SectionId;
  return defaultSection();
}

export function sectionLabel(id: SectionId): string {
  return SECTIONS.find((s) => s.id === id)?.label ?? '';
}

export function isAllowed(role: Role, id: SectionId): boolean {
  return SECTIONS.some((s) => s.id === id && s.roles.includes(role));
}
