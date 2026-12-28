'use client';

import { useEffect, useState } from 'react';
import { api, ApiError, setCsrfToken } from '@/lib/api';
import { AuditLog, type AuditRow } from '@/components/audit-log';
import { AppShell, type Role } from '@/components/app-shell';

// Audit page inside the new application shell. Reads the feed and resolves actor names.
type Me = { user: { id: string; role: Role; firstName: string; lastName: string; email: string }; csrfToken: string };
type UserLite = { id: string; firstName: string; lastName: string };
type RawAudit = Omit<AuditRow, 'actorName'>;
type View =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; me: Me; rows: AuditRow[] };

export default function AuditPage() {
  const [view, setView] = useState<View>({ kind: 'loading' });

  const load = async () => {
    setView({ kind: 'loading' });
    try {
      const me = await api<Me>('/api/v1/auth/me');
      setCsrfToken(me.csrfToken);
      if (me.user.role === 'user') {
        setView({ kind: 'error', message: 'گزارش رویدادها فقط برای مدیران قابل مشاهده است.' });
        return;
      }
      const [audit, users] = await Promise.all([
        api<RawAudit[]>('/api/v1/audit'),
        api<UserLite[]>('/api/v1/users?limit=200').catch(() => [] as UserLite[]),
      ]);
      const names = new Map(users.map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()]));
      setView({ kind: 'ready', me, rows: audit.map((r) => ({ ...r, actorName: r.actorId ? names.get(r.actorId) ?? null : null })) });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setView({ kind: 'signed-out' }); return; }
      setView({ kind: 'error', message: e instanceof ApiError ? e.code : 'بارگذاری گزارش انجام نشد.' });
    }
  };

  useEffect(() => { void load(); }, []);

  if (view.kind === 'loading') {
    return <div className="app-standalone"><div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری گزارش…</div></div>;
  }
  if (view.kind === 'signed-out') {
    return (
      <div className="app-standalone">
        <div className="empty-state">
          <strong>ابتدا وارد شوید</strong>
          <p>برای دیدن گزارش رویدادها به فضای کاری بروید و وارد شوید.</p>
          <div className="empty-state-action"><a className="btn primary" href="/">ورود به سامانه</a></div>
        </div>
      </div>
    );
  }
  if (view.kind === 'error') {
    return (
      <div className="app-standalone">
        <div className="notice error">{view.message} <button className="btn small" onClick={() => void load()}>تلاش دوباره</button></div>
      </div>
    );
  }

  const { me, rows } = view;
  return (
    <AppShell
      active="audit"
      title="گزارش رویدادها"
      description="هر کاری که در سامانه انجام شده، همین‌جا ثبت می‌شود."
      role={me.user.role}
      userName={`${me.user.firstName} ${me.user.lastName}`.trim()}
      userEmail={me.user.email}
      onSignOut={async () => { await api('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined); setCsrfToken(null); window.location.assign('/'); }}
    >
      <AuditLog rows={rows} onRefresh={() => void load()} />
    </AppShell>
  );
}
