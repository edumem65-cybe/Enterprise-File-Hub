'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocale } from '@/components/locale-provider';

// Application shell: grouped sidebar, a calm top bar with language, direction, theme and one user menu,
// and a drawer on small screens. Every item links to a designed page.

export type Role = 'user' | 'region_manager' | 'super_admin';

export type NavItem = { id: string; label: string; icon: string; href: string; count?: number; roles?: Role[] };
export type NavGroup = { title: string; items: NavItem[] };

export const NAV_GROUPS: NavGroup[] = [
  {
    title: 'کار من',
    items: [
      { id: 'files', label: 'فایل‌های من', icon: '▤', href: '/files' },
      { id: 'recent', label: 'اخیر', icon: '◷', href: '/favorites' },
      { id: 'favorites', label: 'علاقه‌مندی‌ها', icon: '★', href: '/favorites' },
      { id: 'trash', label: 'سطل زباله', icon: '⌫', href: '/trash' },
    ],
  },
  {
    title: 'همکاری',
    items: [
      { id: 'shared', label: 'اشتراک‌گذاری‌شده با من', icon: '⇄', href: '/shared' },
      { id: 'documents', label: 'اسناد', icon: '▧', href: '/documents' },
      { id: 'library', label: 'انتشار عمومی', icon: '◈', href: '/library/dashboard' },
    ],
  },
  {
    title: 'مدیریت',
    items: [
      { id: 'users', label: 'کاربران', icon: '♙', href: '/users', roles: ['region_manager', 'super_admin'] },
      { id: 'reports', label: 'داشبورد', icon: '▥', href: '/dashboard', roles: ['region_manager', 'super_admin'] },
      { id: 'quarantine', label: 'قرنطینه', icon: '⚑', href: '/quarantine', roles: ['region_manager', 'super_admin'] },
      { id: 'library-manage', label: 'دسته‌بندی انتشار', icon: '◫', href: '/library/manage', roles: ['super_admin'] },
    ],
  },
  {
    title: 'سامانه',
    items: [
      { id: 'scan', label: 'بررسی امنیتی', icon: '⛨', href: '/scan' },
      { id: 'audit', label: 'گزارش رویدادها', icon: '≡', href: '/audit', roles: ['region_manager', 'super_admin'] },
      { id: 'profile', label: 'پروفایل و سهمیه', icon: '◉', href: '/profile' },
    ],
  },
];

export function visibleGroups(role: Role): NavGroup[] {
  return NAV_GROUPS
    .map((g) => ({ ...g, items: g.items.filter((i) => !i.roles || i.roles.includes(role)) }))
    .filter((g) => g.items.length > 0);
}

const ROLE_LABEL: Record<Role, string> = { user: 'کاربر', region_manager: 'مدیر منطقه', super_admin: 'مدیر ارشد' };

type ShellProps = {
  active: string;
  title: string;
  description?: string;
  role: Role;
  userName: string;
  userEmail: string;
  onSignOut?: () => void;
  actions?: ReactNode;
  children: ReactNode;
};

function Segmented({ label, options, value, onChange }: {
  label: string;
  options: { value: string; text: string }[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="app-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          className={value === o.value ? 'is-on' : undefined}
          onClick={() => onChange(o.value)}
        >
          {o.text}
        </button>
      ))}
    </div>
  );
}

export function AppShell({ active, title, description, role, userName, userEmail, onSignOut, actions, children }: ShellProps) {
  const [drawer, setDrawer] = useState(false);
  const [menu, setMenu] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [direction, setDirection] = useState<'rtl' | 'ltr'>('rtl');
  const { locale, setLocale } = useLocale();
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const current = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    setTheme(current);
    setDirection(document.documentElement.dir === 'ltr' ? 'ltr' : 'rtl');
    const close = (e: MouseEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenu(false); setDrawer(false); } };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, []);

  const applyTheme = (next: 'light' | 'dark') => {
    setTheme(next);
    document.documentElement.dataset.theme = next;
    window.localStorage.setItem('filehub:theme', next);
  };

  const applyDirection = (next: 'rtl' | 'ltr') => {
    setDirection(next);
    document.documentElement.dir = next;
    window.localStorage.setItem('filehub:direction', next);
  };

  const applyLocale = (next: 'fa' | 'en') => {
    setLocale(next);
    document.documentElement.lang = next;
  };

  const initials = userName.trim().slice(0, 1) || '•';

  return (
    <div className={drawer ? 'app-shell drawer-open' : 'app-shell'}>
      <aside className="app-sidebar" aria-label="ناوبری اصلی">
        <div className="app-brand">
          <span className="app-brand-mark" aria-hidden="true">▣</span>
          <span><strong>هاب فایل سازمانی</strong><small>مدیریت امن فایل</small></span>
        </div>
        <nav className="app-nav">
          {visibleGroups(role).map((g) => (
            <div className="app-nav-group" key={g.title}>
              <p className="app-nav-title">{g.title}</p>
              {g.items.map((item) => (
                <a
                  key={item.id}
                  href={item.href}
                  className={item.id === active ? 'app-nav-link is-active' : 'app-nav-link'}
                  aria-current={item.id === active ? 'page' : undefined}
                  onClick={() => setDrawer(false)}
                >
                  <span className="app-nav-icon" aria-hidden="true">{item.icon}</span>
                  <span>{item.label}</span>
                  {item.count ? <span className="app-nav-count">{item.count}</span> : null}
                </a>
              ))}
            </div>
          ))}
        </nav>
        <div className="app-sidebar-foot">
          <div className="app-avatar" aria-hidden="true">{initials}</div>
          <div className="app-sidebar-who">
            <strong>{userName}</strong>
            <span dir="ltr">{userEmail}</span>
          </div>
        </div>
      </aside>

      {drawer && <button className="app-scrim" aria-label="بستن منو" onClick={() => setDrawer(false)} />}

      <div className="app-main">
        <header className="app-topbar">
          <button className="app-menu-btn" aria-label="باز کردن منو" aria-expanded={drawer} onClick={() => setDrawer((v) => !v)}>☰</button>
          <div className="app-topbar-title">
            <h1>{title}</h1>
            {description && <p>{description}</p>}
          </div>
          <div className="app-topbar-actions">
            <Segmented
              label="زبان"
              value={locale === 'en' ? 'en' : 'fa'}
              onChange={(v) => applyLocale(v as 'fa' | 'en')}
              options={[{ value: 'fa', text: 'FA' }, { value: 'en', text: 'EN' }]}
            />
            <Segmented
              label="جهت صفحه"
              value={direction}
              onChange={(v) => applyDirection(v as 'rtl' | 'ltr')}
              options={[{ value: 'rtl', text: 'RTL' }, { value: 'ltr', text: 'LTR' }]}
            />
            <button
              type="button"
              className="app-icon-btn"
              aria-label={theme === 'dark' ? 'حالت روشن' : 'حالت تاریک'}
              onClick={() => applyTheme(theme === 'dark' ? 'light' : 'dark')}
            >
              {theme === 'dark' ? '☀' : '☾'}
            </button>
            {actions}
            <div className="app-usermenu" ref={menuRef}>
              <button className="app-usermenu-btn" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)}>
                <span className="app-avatar small" aria-hidden="true">{initials}</span>
                <span className="app-usermenu-name">{userName}</span>
              </button>
              {menu && (
                <div className="app-menu" role="menu">
                  <div className="app-menu-head">
                    <strong>{userName}</strong>
                    <span className="muted">{ROLE_LABEL[role]}</span>
                  </div>
                  <a role="menuitem" className="app-menu-item" href="/profile" onClick={() => setMenu(false)}>پروفایل و سهمیه</a>
                  {onSignOut && <button role="menuitem" className="app-menu-item danger" onClick={onSignOut}>خروج از حساب</button>}
                </div>
              )}
            </div>
          </div>
        </header>
        <main className="app-content">{children}</main>
      </div>
    </div>
  );
}
