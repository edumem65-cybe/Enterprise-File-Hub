// One dashboard, one list of sections. What a person sees depends only on their role.
// Sections are the only navigation: there are no separate pages for files, public library, or administration.
// Keep this file the single source of truth for section order, labels and access.

export type Role = 'user' | 'region_manager' | 'super_admin';

export type SectionId =
  | 'files'
  | 'publications'
  | 'shared'
  | 'favorites'
  | 'recent'
  | 'trash'
  | 'profile'
  | 'documents'
  | 'users'
  | 'library-categories'
  | 'reports'
  | 'quarantine'
  | 'scan'
  | 'audit';

export type Section = {
  id: SectionId;
  label: string;
  group: 'کار من' | 'همکاری' | 'مدیریت' | 'سامانه';
  // Roles that see this section. Scope within a section (own, managed, or all) is decided by the server.
  roles: Role[];
};

export const SECTIONS: Section[] = [
  { id: 'files', label: 'فایل‌های من', group: 'کار من', roles: ['user', 'region_manager', 'super_admin'] },
  { id: 'publications', label: 'انتشار عمومی', group: 'کار من', roles: ['user', 'region_manager', 'super_admin'] },
  { id: 'recent', label: 'اخیر', group: 'کار من', roles: ['user', 'region_manager', 'super_admin'] },
  { id: 'favorites', label: 'علاقه‌مندی‌ها', group: 'کار من', roles: ['user', 'region_manager', 'super_admin'] },
  { id: 'trash', label: 'سطل زباله', group: 'کار من', roles: ['user', 'region_manager', 'super_admin'] },
  { id: 'shared', label: 'اشتراک‌گذاری‌شده با من', group: 'همکاری', roles: ['user', 'region_manager', 'super_admin'] },
  { id: 'documents', label: 'اسناد', group: 'همکاری', roles: ['user', 'region_manager', 'super_admin'] },
  { id: 'users', label: 'کاربران', group: 'مدیریت', roles: ['region_manager', 'super_admin'] },
  { id: 'library-categories', label: 'دسته‌بندی انتشار', group: 'مدیریت', roles: ['super_admin'] },
  { id: 'reports', label: 'داشبورد و آمار', group: 'مدیریت', roles: ['region_manager', 'super_admin'] },
  { id: 'quarantine', label: 'قرنطینه', group: 'مدیریت', roles: ['region_manager', 'super_admin'] },
  { id: 'scan', label: 'بررسی امنیتی', group: 'سامانه', roles: ['user', 'region_manager', 'super_admin'] },
  { id: 'audit', label: 'گزارش رویدادها', group: 'سامانه', roles: ['region_manager', 'super_admin'] },
  { id: 'profile', label: 'پروفایل و سهمیه', group: 'سامانه', roles: ['user', 'region_manager', 'super_admin'] },
];

// Sections a role can open, in display order, grouped for the sidebar.
export function sectionsFor(role: Role): Section[] {
  return SECTIONS.filter((s) => s.roles.includes(role));
}

export function sectionGroups(role: Role): { group: Section['group']; items: Section[] }[] {
  const order: Section['group'][] = ['کار من', 'همکاری', 'مدیریت', 'سامانه'];
  return order
    .map((group) => ({ group, items: sectionsFor(role).filter((s) => s.group === group) }))
    .filter((g) => g.items.length > 0);
}

// Section to open when the page is loaded without a choice.
export function defaultSection(role: Role): SectionId {
  return role === 'user' ? 'files' : 'files';
}

export function isAllowed(role: Role, id: SectionId): boolean {
  return SECTIONS.some((s) => s.id === id && s.roles.includes(role));
}
