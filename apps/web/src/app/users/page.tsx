'use client';

import { useEffect, useMemo, useState } from 'react';
import { api, ApiError, setCsrfToken } from '@/lib/api';
import { AppShell, type Role } from '@/components/app-shell';
import './users-page.css';

// User management in the new design. Read-only view: search, role filter, unit, quota and status.
type Me = { user: { id: string; role: Role; firstName: string; lastName: string; email: string }; csrfToken: string };
type UserRow = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  status: string;
  orgUnit?: string | null;
  quotaBytes?: string | null;
  maxFiles?: number | null;
};
type View =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'forbidden' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; me: Me; users: UserRow[] };

const ROLE_TEXT: Record<Role, string> = { super_admin: 'مدیر ارشد', region_manager: 'مدیر منطقه', user: 'کاربر' };

function bytesText(raw?: string | null): string {
  if (raw === null || raw === undefined || raw === '') return 'بدون سقف';
  const n = Number(raw);
  if (!Number.isFinite(n)) return '—';
  if (n === 0) return 'بدون سقف';
  const units = ['بایت', 'کیلوبایت', 'مگابایت', 'گیگابایت', 'ترابایت'];
  let v = n, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 }).format(v)} ${units[i]}`;
}

const initial = (u: UserRow) => (u.firstName || u.email || '•').trim().slice(0, 1);

export default function UsersPage() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [query, setQuery] = useState('');
  const [role, setRole] = useState<'all' | Role>('all');

  const load = async () => {
    setView({ kind: 'loading' });
    try {
      const me = await api<Me>('/api/v1/auth/me');
      setCsrfToken(me.csrfToken);
      if (me.user.role === 'user') { setView({ kind: 'forbidden' }); return; }
      const users = await api<UserRow[]>('/api/v1/users?limit=200');
      setView({ kind: 'ready', me, users });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setView({ kind: 'signed-out' }); return; }
      setView({ kind: 'error', message: e instanceof ApiError ? e.code : 'بارگذاری کاربران انجام نشد.' });
    }
  };

  useEffect(() => { void load(); }, []);

  const users = view.kind === 'ready' ? view.users : [];
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return users.filter((u) => {
      if (role !== 'all' && u.role !== role) return false;
      if (!q) return true;
      return [u.firstName, u.lastName, u.email, u.orgUnit ?? ''].join(' ').toLowerCase().includes(q);
    });
  }, [users, query, role]);

  if (view.kind === 'loading') {
    return <div className="app-standalone"><div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری کاربران…</div></div>;
  }
  if (view.kind === 'signed-out') {
    return (
      <div className="app-standalone">
        <div className="empty-state"><strong>ابتدا وارد شوید</strong><p>برای دیدن کاربران وارد حساب مدیر خود شوید.</p><div className="empty-state-action"><a className="btn primary" href="/login">ورود</a></div></div>
      </div>
    );
  }
  if (view.kind === 'forbidden') {
    return <div className="app-standalone"><div className="empty-state"><strong>دسترسی ندارید</strong><p>مدیریت کاربران فقط برای مدیران قابل مشاهده است.</p></div></div>;
  }
  if (view.kind === 'error') {
    return <div className="app-standalone"><div className="notice error">{view.message} <button className="btn small" onClick={() => void load()}>تلاش دوباره</button></div></div>;
  }

  const { me } = view;
  const active = users.filter((u) => u.status === 'active').length;

  return (
    <AppShell
      active="users"
      title="مدیریت کاربران"
      description="نقش‌ها، واحدها، سهمیه و وضعیت حساب‌ها."
      role={me.user.role}
      userName={`${me.user.firstName} ${me.user.lastName}`.trim()}
      userEmail={me.user.email}
      onSignOut={async () => { await api('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined); setCsrfToken(null); window.location.assign('/login'); }}
    >
      <div className="users-summary">
        <div className="users-stat"><span>کل کاربران</span><strong>{formatFa(users.length)}</strong></div>
        <div className="users-stat"><span>فعال</span><strong>{formatFa(active)}</strong></div>
        <div className="users-stat"><span>غیرفعال</span><strong>{formatFa(users.length - active)}</strong></div>
      </div>

      <div className="users-card">
        <div className="users-tools">
          <input
            className="users-search"
            type="search"
            placeholder="جست‌وجو با نام، ایمیل یا واحد"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="جست‌وجوی کاربران"
          />
          <select className="users-select" value={role} onChange={(e) => setRole(e.target.value as 'all' | Role)} aria-label="فیلتر نقش">
            <option value="all">همه‌ی نقش‌ها</option>
            <option value="super_admin">مدیر ارشد</option>
            <option value="region_manager">مدیر منطقه</option>
            <option value="user">کاربر</option>
          </select>
        </div>

        <div className="users-table-wrap">
          <table className="users-table">
            <thead>
              <tr>
                <th scope="col">کاربر</th>
                <th scope="col">نقش</th>
                <th scope="col">واحد سازمانی</th>
                <th scope="col">سهمیه</th>
                <th scope="col">وضعیت</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((u) => (
                <tr key={u.id}>
                  <td>
                    <div className="users-person">
                      <span className="users-avatar" aria-hidden="true">{initial(u)}</span>
                      <span className="users-name">
                        <strong>{`${u.firstName} ${u.lastName}`.trim() || '—'}</strong>
                        <small dir="ltr">{u.email}</small>
                      </span>
                    </div>
                  </td>
                  <td><span className={`users-role role-${u.role}`}>{ROLE_TEXT[u.role] ?? u.role}</span></td>
                  <td>{u.orgUnit ?? '—'}</td>
                  <td>
                    <span className="users-quota">{bytesText(u.quotaBytes)}</span>
                    {u.maxFiles ? <small className="users-quota-sub">حداکثر {formatFa(u.maxFiles)} فایل</small> : null}
                  </td>
                  <td>
                    <span className={u.status === 'active' ? 'users-state is-on' : 'users-state'}>
                      {u.status === 'active' ? 'فعال' : 'غیرفعال'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered.length === 0 && (
            <div className="users-empty">کاربری با این جست‌وجو پیدا نشد.</div>
          )}
        </div>
      </div>
    </AppShell>
  );
}

function formatFa(n: number): string {
  return new Intl.NumberFormat('fa-IR').format(n);
}
