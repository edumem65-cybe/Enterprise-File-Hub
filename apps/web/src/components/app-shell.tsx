'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from '@/components/icons';
import { sectionGroups, type Role, type SectionId } from '@/lib/sections';

// Application frame. On wide screens the navigation is a fixed sidebar beside the content.
// On narrow screens the same sidebar becomes a drawer opened by the menu button.
// The interface is Persian and right-to-left only.

const ICONS: Record<SectionId, IconName> = {
  files: 'files',
  publications: 'publish',
  favorites: 'favorites',
  trash: 'trash',
  shared: 'shared',
  'access-requests': 'requests',
  documents: 'documents',
  users: 'users',
  'library-categories': 'categories',
  reports: 'reports',
  quarantine: 'quarantine',
  scan: 'scan',
  audit: 'audit',
  profile: 'profile',
};

const ROLE_LABEL: Record<Role, string> = { user: 'کاربر', region_manager: 'مدیر منطقه', super_admin: 'مدیر ارشد' };

type ShellProps = {
  active: SectionId;
  title: string;
  description?: string;
  role: Role;
  userName: string;
  userEmail: string;
  onSignOut?: () => void;
  onChangePassword?: () => void;
  children: ReactNode;
};

export function AppShell({ active, title, role, userName, userEmail, onSignOut, onChangePassword, children }: ShellProps) {
  const [drawer, setDrawer] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [isNarrow, setIsNarrow] = useState(false);
  const [menu, setMenu] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const drawerWasOpen = useRef(false);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 1080px)');
    const syncViewport = () => setIsNarrow(media.matches);
    syncViewport();
    media.addEventListener('change', syncViewport);
    document.documentElement.dir = 'rtl';
    document.documentElement.lang = 'fa';
    try {
      const saved = window.localStorage.getItem('filehub:theme');
      const next = saved === 'dark' || saved === 'light' ? saved : document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
      document.documentElement.dataset.theme = next;
      setTheme(next);
    } catch {
      setTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
    }
    const close = (e: PointerEvent) => { if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenu(false); setDrawer(false); } };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc); media.removeEventListener('change', syncViewport); };
  }, []);

  // Focus management only matters for the drawer (narrow screens); on wide screens the sidebar is always visible.
  useEffect(() => {
    if (!drawer) {
      if (drawerWasOpen.current) menuButtonRef.current?.focus();
      drawerWasOpen.current = false;
      return;
    }
    drawerWasOpen.current = true;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusable = () => Array.from(sidebarRef.current?.querySelectorAll<HTMLElement>(
      'a[href], button:not(:disabled), [tabindex]:not([tabindex="-1"])',
    ) ?? []).filter((element) => element.getClientRects().length > 0);
    const frame = window.requestAnimationFrame(() => focusable()[0]?.focus());
    const trap = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (!items.length) { event.preventDefault(); return; }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', trap);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('keydown', trap);
      document.body.style.overflow = previousOverflow;
    };
  }, [drawer]);

  const applyTheme = (next: 'light' | 'dark') => {
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try { window.localStorage.setItem('filehub:theme', next); } catch { /* Session preference remains active. */ }
  };

  const initials = userName.trim().slice(0, 1) || '•';

  return (
    <div className={`app-shell${drawer ? ' drawer-open' : ''}${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>
      <a className="app-skip-link" href="#main-content">پرش به محتوای اصلی</a>

      <aside ref={sidebarRef} id="app-drawer" className="app-sidebar app-drawer" aria-label="ناوبری اصلی" aria-hidden={false}>
        <div className="app-brand">
          <span className="app-brand-mark" aria-hidden="true"><Icon name="categories" size={20} /></span>
          <span><strong>آپلودر سازمانی</strong><small>مدیریت امن فایل و اسناد</small></span>
        </div>
        <nav className="app-nav" id="primary-navigation" aria-label="بخش‌های سامانه">
          {sectionGroups(role).map((g) => (
            <div className="app-nav-group" key={g.group}>
              <p className="app-nav-title">{g.group}</p>
              {g.items.map((item) => (
                <a
                  key={item.id}
                  href={`/?section=${item.id}`}
                  className={item.id === active ? 'app-nav-link is-active' : 'app-nav-link'}
                  aria-current={item.id === active ? 'page' : undefined}
                  title={sidebarCollapsed ? item.label : undefined}
                  onClick={() => setDrawer(false)}
                >
                  <span className="app-nav-icon" aria-hidden="true"><Icon name={ICONS[item.id]} size={19} /></span>
                  <span>{item.label}</span>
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
          <button ref={menuButtonRef} type="button" className="app-menu-btn" aria-label="جمع یا باز کردن نوار کناری" aria-controls="primary-navigation" aria-expanded={isNarrow ? drawer : !sidebarCollapsed} onClick={() => { if (window.matchMedia('(max-width: 1080px)').matches) setDrawer((v) => !v); else setSidebarCollapsed((v) => !v); }}>
            <Icon name="menu" size={20} />
          </button>
          <div className="app-topbar-title">
            <h1>{title}</h1>
          </div>
          <div className="app-topbar-actions">
            <button type="button" className="app-icon-btn" aria-label={theme === 'dark' ? 'حالت روشن' : 'حالت تاریک'} onClick={() => applyTheme(theme === 'dark' ? 'light' : 'dark')}>
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={18} />
            </button>
            <div className="app-usermenu" ref={menuRef}>
              <button className="app-usermenu-btn" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)}>
                <span className="app-avatar small" aria-hidden="true">{initials}</span>
                <span className="app-usermenu-name">{ROLE_LABEL[role]}</span>
              </button>
              {menu && (
                <div className="app-menu" role="menu">
                  <div className="app-menu-head">
                    <strong>{userName}</strong>
                    <span className="muted" dir="ltr">{userEmail}</span>
                  </div>
                  <a role="menuitem" className="app-menu-item" href="/?section=profile" onClick={() => setMenu(false)}>
                    <Icon name="profile" size={17} /> پروفایل و سهمیه
                  </a>
                  {onChangePassword && (
                    <button role="menuitem" className="app-menu-item" onClick={() => { setMenu(false); onChangePassword(); }}>
                      <Icon name="key" size={17} /> تغییر گذرواژه
                    </button>
                  )}
                  {onSignOut && (
                    <button type="button" role="menuitem" className="app-menu-item danger" onClick={() => { setMenu(false); onSignOut?.(); }}>
                      <Icon name="logout" size={17} /> خروج از حساب
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>
        <main id="main-content" className="app-content" data-entered="true" tabIndex={-1}>{children}</main>
      </div>
    </div>
  );
}
