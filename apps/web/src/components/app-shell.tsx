'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocale } from '@/components/locale-provider';
import { Icon, type IconName } from '@/components/icons';
import { sectionGroups, type Role, type SectionId } from '@/lib/sections';

// Application frame of the unified dashboard: a sidebar built from the section registry, a top bar with
// language, direction, theme and one user menu (profile, change password, sign out), and a drawer on small screens.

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

function Segmented({ label, options, value, onChange }: {
  label: string;
  options: { value: string; text: string }[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="app-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} className={value === o.value ? 'is-on' : undefined} onClick={() => onChange(o.value)}>
          {o.text}
        </button>
      ))}
    </div>
  );
}

export function AppShell({ active, title, description, role, userName, userEmail, onSignOut, onChangePassword, children }: ShellProps) {
  const [drawer, setDrawer] = useState(false);
  const [menu, setMenu] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [direction, setDirection] = useState<'rtl' | 'ltr'>('rtl');
  const { locale, setLocale } = useLocale();
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const drawerWasOpen = useRef(false);

  useEffect(() => {
    try {
      const savedTheme = window.localStorage.getItem('filehub:theme');
      const savedDirection = window.localStorage.getItem('filehub:direction');
      const nextTheme = savedTheme === 'dark' || savedTheme === 'light'
        ? savedTheme
        : document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
      const nextDirection = savedDirection === 'ltr' || savedDirection === 'rtl'
        ? savedDirection
        : document.documentElement.dir === 'ltr' ? 'ltr' : 'rtl';
      document.documentElement.dataset.theme = nextTheme;
      document.documentElement.dir = nextDirection;
      setTheme(nextTheme);
      setDirection(nextDirection);
    } catch {
      setTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
      setDirection(document.documentElement.dir === 'ltr' ? 'ltr' : 'rtl');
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
    const previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const sidebar = sidebarRef.current;
    const focusable = () => Array.from(sidebar?.querySelectorAll<HTMLElement>(
      'a[href], button:not(:disabled), [tabindex]:not([tabindex="-1"])',
    ) ?? []).filter((element) => element.getClientRects().length > 0);
    // Wait one frame so the drawer's open class and responsive layout are committed before moving focus.
    const focusFrame = window.requestAnimationFrame(() => focusable()[0]?.focus());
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
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener('keydown', trap);
      document.body.style.overflow = previousBodyOverflow;
    };
  }, [drawer]);

  const applyTheme = (next: 'light' | 'dark') => {
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try { window.localStorage.setItem('filehub:theme', next); } catch { /* Session preference remains active. */ }
  };

  const applyDirection = (next: 'rtl' | 'ltr') => {
    setDirection(next);
    document.documentElement.dir = next;
    try { window.localStorage.setItem('filehub:direction', next); } catch { /* Session preference remains active. */ }
  };

  const applyLocale = (next: 'fa' | 'en') => {
    setLocale(next);
    const nextDirection = next === 'en' ? 'ltr' : 'rtl';
    setDirection(nextDirection);
    document.documentElement.lang = next;
    document.documentElement.dir = nextDirection;
    try { window.localStorage.setItem('filehub:direction', nextDirection); } catch { /* Session direction still changes. */ }
  };

  const initials = userName.trim().slice(0, 1) || '•';

  return (
    <div className={drawer ? 'app-shell drawer-open' : 'app-shell'}>
      <a className="app-skip-link" href="#main-content">پرش به محتوای اصلی</a>
      <aside ref={sidebarRef} className="app-sidebar" aria-label="ناوبری اصلی">
        <div className="app-brand">
          <span className="app-brand-mark" aria-hidden="true"><Icon name="categories" size={20} /></span>
          <span><strong>هاب فایل سازمانی</strong><small>آرشیو امن آموزشی</small></span>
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
          <button ref={menuButtonRef} type="button" className="app-menu-btn" aria-label="باز کردن منو" aria-controls="primary-navigation" aria-expanded={drawer} onClick={() => setDrawer((v) => !v)}>
            <Icon name="menu" size={20} />
          </button>
          <div className="app-topbar-title">
            <h1>{title}</h1>
            {description && <p>{description}</p>}
          </div>
          <div className="app-topbar-actions">
            <Segmented label="زبان" value={locale === 'en' ? 'en' : 'fa'} onChange={(v) => applyLocale(v as 'fa' | 'en')} options={[{ value: 'fa', text: 'FA' }, { value: 'en', text: 'EN' }]} />
            <Segmented label="جهت صفحه" value={direction} onChange={(v) => applyDirection(v as 'rtl' | 'ltr')} options={[{ value: 'rtl', text: 'RTL' }, { value: 'ltr', text: 'LTR' }]} />
            <button type="button" className="app-icon-btn" aria-label={theme === 'dark' ? 'حالت روشن' : 'حالت تاریک'} onClick={() => applyTheme(theme === 'dark' ? 'light' : 'dark')}>
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={18} />
            </button>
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
