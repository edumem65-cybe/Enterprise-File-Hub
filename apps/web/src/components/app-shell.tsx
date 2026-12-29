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

  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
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
          <span className="app-brand-mark" aria-hidden="true"><Icon name="categories" size={20} /></span>
          <span><strong>هاب فایل سازمانی</strong><small>آرشیو امن آموزشی</small></span>
        </div>
        <nav className="app-nav">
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
          <button className="app-menu-btn" aria-label="باز کردن منو" aria-expanded={drawer} onClick={() => setDrawer((v) => !v)}>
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
                    <button role="menuitem" className="app-menu-item danger" onClick={onSignOut}>
                      <Icon name="logout" size={17} /> خروج از حساب
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>
        <main className="app-content" data-entered="true">{children}</main>
      </div>
    </div>
  );
}
