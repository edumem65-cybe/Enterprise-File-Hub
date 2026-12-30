'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from '@/components/icons';
import { sectionGroups, type Role, type SectionId } from '@/lib/sections';

// Application frame, in the light design: a quiet top bar (brand, menu, user, theme) and centred content.
// Navigation between sections lives in a drawer opened by the menu button, on every screen size.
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
  const [menu, setMenu] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const drawerWasOpen = useRef(false);

  useEffect(() => {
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
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc); };
  }, []);

  useEffect(() => {
    if (!drawer) {
      if (drawerWasOpen.current) menuButtonRef.current?.focus();
      drawerWasOpen.current = false;
      return;
    }
    drawerWasOpen.current = true;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusable = () => Array.from(drawerRef.current?.querySelectorAll<HTMLElement>(
      'a[href], button:not(:disabled), [tabindex]:not([tabindex="-1"])',
    ) ?? []);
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
    <div className={drawer ? 'app-shell drawer-open' : 'app-shell'}>
      <a className="app-skip-link" href="#main-content">پرش به محتوای اصلی</a>

      <header className="app-topbar">
        <div className="app-topbar-start">
          <button ref={menuButtonRef} type="button" className="app-menu-btn" aria-label="باز کردن منو" aria-controls="app-drawer" aria-expanded={drawer} onClick={() => setDrawer((v) => !v)}>
            <Icon name="menu" size={20} />
          </button>
          <span className="app-brand-title">{title}</span>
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

      {drawer && <button className="app-scrim" aria-label="بستن منو" onClick={() => setDrawer(false)} />}

      <aside ref={drawerRef} id="app-drawer" className="app-drawer" aria-label="بخش‌های سامانه" aria-hidden={!drawer}>
        <div className="app-drawer-head">
          <span className="app-brand-mark" aria-hidden="true"><Icon name="categories" size={18} /></span>
          <div>
            <strong>هاب فایل سازمانی</strong>
            <small>آرشیو امن آموزشی</small>
          </div>
        </div>
        <nav className="app-nav" aria-label="بخش‌های سامانه">
          {sectionGroups(role).map((g) => (
            <div className="app-nav-group" key={g.group}>
              <p className="app-nav-title">{g.group}</p>
              {g.items.map((item) => (
                <a
                  key={item.id}
                  href={`/?section=${item.id}`}
                  className={item.id === active ? 'app-nav-link is-active' : 'app-nav-link'}
                  aria-current={item.id === active ? 'page' : undefined}
                  onClick={() => setDrawer(false)}
                >
                  <span className="app-nav-icon" aria-hidden="true"><Icon name={ICONS[item.id]} size={18} /></span>
                  <span>{item.label}</span>
                </a>
              ))}
            </div>
          ))}
        </nav>
      </aside>

      <main id="main-content" className="app-content" data-entered="true" tabIndex={-1}>{children}</main>
    </div>
  );
}
