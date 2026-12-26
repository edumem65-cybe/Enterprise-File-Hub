'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, setCsrfToken } from '@/lib/api';
import { AppShell, type Role } from '@/components/app-shell';
import './profile-page.css';

// Profile and quota in the new design: identity, storage use, file count, and the devices signed in to this account.
type Me = {
  user: { id: string; role: Role; firstName: string; lastName: string; email: string; orgUnit?: string | null; status: string; quotaBytes: string | null; maxFiles: number | null };
  usage: { usedBytes: string; reservedBytes: string; fileCount: number; reservedFiles: number };
  csrfToken: string;
};
type SessionView = { id: string; createdAt: number; lastSeenAt: number; expiresAt: number; ipAddress: string | null; deviceLabel: string | null; current: boolean };
type View =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; me: Me };

const ROLE_TEXT: Record<Role, string> = { super_admin: 'مدیر ارشد', region_manager: 'مدیر منطقه', user: 'کاربر' };
const fa = (n: number) => new Intl.NumberFormat('fa-IR').format(n);

function bytesText(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return 'نامحدود';
  const n = Number(raw);
  if (!Number.isFinite(n)) return '—';
  if (n === 0) return '۰ بایت';
  const units = ['بایت', 'کیلوبایت', 'مگابایت', 'گیگابایت', 'ترابایت'];
  let v = n, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 }).format(v)} ${units[i]}`;
}

const when = (ms: number) => new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms));

export default function ProfilePage() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [sessions, setSessions] = useState<SessionView[]>([]);
  const [sessionsError, setSessionsError] = useState('');
  const [busy, setBusy] = useState(false);

  const loadSessions = useCallback(async () => {
    try {
      setSessions(await api<SessionView[]>('/api/v1/sessions'));
      setSessionsError('');
    } catch (e) {
      setSessionsError(e instanceof ApiError ? e.code : 'فهرست دستگاه‌ها بارگذاری نشد.');
    }
  }, []);

  const load = useCallback(async () => {
    setView({ kind: 'loading' });
    try {
      const me = await api<Me>('/api/v1/auth/me');
      setCsrfToken(me.csrfToken);
      setView({ kind: 'ready', me });
      await loadSessions();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setView({ kind: 'signed-out' }); return; }
      setView({ kind: 'error', message: e instanceof ApiError ? e.code : 'بارگذاری پروفایل انجام نشد.' });
    }
  }, [loadSessions]);

  useEffect(() => { void load(); }, [load]);

  const closeSession = async (s: SessionView) => {
    if (!window.confirm(s.current ? 'این دستگاه بسته می‌شود و از حساب خارج می‌شوید. ادامه می‌دهید؟' : 'این دستگاه از حساب خارج شود؟')) return;
    setBusy(true);
    try {
      await api(`/api/v1/sessions/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
      if (s.current) { window.location.assign('/login'); return; }
      await loadSessions();
    } catch (e) {
      setSessionsError(e instanceof ApiError ? e.code : 'بستن نشست انجام نشد.');
    } finally {
      setBusy(false);
    }
  };

  const closeOthers = async () => {
    if (!window.confirm('از همه‌ی دستگاه‌های دیگر خارج شوید؟ این دستگاه فعال می‌ماند.')) return;
    setBusy(true);
    try {
      await api('/api/v1/sessions/revoke-others', { method: 'POST', body: '{}' });
      await loadSessions();
    } catch (e) {
      setSessionsError(e instanceof ApiError ? e.code : 'خروج از دستگاه‌های دیگر انجام نشد.');
    } finally {
      setBusy(false);
    }
  };

  if (view.kind === 'loading') {
    return <div className="app-standalone"><div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری پروفایل…</div></div>;
  }
  if (view.kind === 'signed-out') {
    return <div className="app-standalone"><div className="empty-state"><strong>ابتدا وارد شوید</strong><p>برای دیدن پروفایل و سهمیه‌ی خود وارد حساب شوید.</p><div className="empty-state-action"><a className="btn primary" href="/login">ورود</a></div></div></div>;
  }
  if (view.kind === 'error') {
    return <div className="app-standalone"><div className="notice error">{view.message} <button className="btn small" onClick={() => void load()}>تلاش دوباره</button></div></div>;
  }

  const { me } = view;
  const used = Number(me.usage.usedBytes) + Number(me.usage.reservedBytes);
  const quota = me.user.quotaBytes === null ? null : Number(me.user.quotaBytes);
  const pct = quota && quota > 0 ? Math.min(100, Math.round((used / quota) * 100)) : 0;
  const name = `${me.user.firstName} ${me.user.lastName}`.trim();
  const filesLeft = me.user.maxFiles ? Math.max(0, me.user.maxFiles - me.usage.fileCount) : null;
  const others = sessions.filter((s) => !s.current).length;

  return (
    <AppShell
      active="profile"
      title="پروفایل و سهمیه"
      description="مشخصات حساب، مصرف فضا و دستگاه‌هایی که وارد حساب شده‌اند."
      role={me.user.role}
      userName={name}
      userEmail={me.user.email}
      onSignOut={async () => { await api('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined); setCsrfToken(null); window.location.assign('/login'); }}
    >
      <div className="profile-grid">
        <section className="profile-card profile-identity">
          <div className="profile-avatar" aria-hidden="true">{(me.user.firstName || '•').slice(0, 1)}</div>
          <div className="profile-id-text">
            <h2>{name || '—'}</h2>
            <span className="profile-email" dir="ltr">{me.user.email}</span>
          </div>
          <dl className="profile-facts">
            <div><dt>نقش</dt><dd>{ROLE_TEXT[me.user.role] ?? me.user.role}</dd></div>
            <div><dt>واحد سازمانی</dt><dd>{me.user.orgUnit ?? '—'}</dd></div>
            <div><dt>وضعیت حساب</dt><dd><span className={me.user.status === 'active' ? 'profile-state is-on' : 'profile-state'}>{me.user.status === 'active' ? 'فعال' : 'غیرفعال'}</span></dd></div>
          </dl>
        </section>

        <section className="profile-card profile-quota">
          <div className="profile-quota-head">
            <h3>فضای مصرفی</h3>
            <span className="profile-pct">{quota ? `${fa(pct)}٪` : 'نامحدود'}</span>
          </div>
          <div className="profile-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="درصد فضای مصرفی">
            <span style={{ width: `${pct}%` }} />
          </div>
          <div className="profile-quota-nums">
            <div><span>مصرف‌شده</span><strong>{bytesText(used)}</strong></div>
            <div><span>سهمیه</span><strong>{bytesText(me.user.quotaBytes)}</strong></div>
            <div><span>باقی‌مانده</span><strong>{quota ? bytesText(Math.max(0, quota - used)) : 'نامحدود'}</strong></div>
          </div>
          <div className="profile-files">
            <span>تعداد فایل‌ها</span>
            <strong>
              {fa(me.usage.fileCount)}
              {me.user.maxFiles ? <small> از {fa(me.user.maxFiles)} ({fa(filesLeft ?? 0)} باقی‌مانده)</small> : null}
            </strong>
          </div>
        </section>

        <section className="profile-card profile-sessions">
          <div className="profile-sessions-head">
            <div>
              <h3>دستگاه‌ها و نشست‌ها</h3>
              <p>دستگاه‌هایی که با این حساب وارد شده‌اند.</p>
            </div>
            <button className="btn small" disabled={busy || others === 0} onClick={() => void closeOthers()}>خروج از بقیه‌ی دستگاه‌ها</button>
          </div>
          {sessionsError && <div className="notice error">{sessionsError}</div>}
          <ul className="profile-session-list">
            {sessions.map((s) => (
              <li key={s.id} className="profile-session">
                <span className="profile-device" aria-hidden="true">▭</span>
                <div className="profile-session-body">
                  <strong>{s.deviceLabel ?? 'دستگاه ناشناخته'} {s.current && <em className="profile-here">این دستگاه</em>}</strong>
                  <span dir="ltr">{s.ipAddress ?? '—'}</span>
                  <small>آخرین فعالیت: {when(s.lastSeenAt)}</small>
                </div>
                <button className="btn small danger" disabled={busy} onClick={() => void closeSession(s)}>{s.current ? 'خروج' : 'بستن'}</button>
              </li>
            ))}
          </ul>
          {sessions.length === 0 && !sessionsError && <div className="profile-empty">نشست فعالی یافت نشد.</div>}
        </section>
      </div>
    </AppShell>
  );
}
