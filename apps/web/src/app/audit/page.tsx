'use client';

import { useEffect, useState } from 'react';
import { api, ApiError, setCsrfToken } from '@/lib/api';
import { AuditLog, type AuditRow } from '@/components/audit-log';

// Stand-alone audit page: reads the audit feed and resolves actor names, without touching the main file manager.
type Me = { user: { id: string; role: string; firstName: string; lastName: string }; csrfToken: string };
type UserLite = { id: string; firstName: string; lastName: string };
type RawAudit = Omit<AuditRow, 'actorName'>;

export default function AuditPage() {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'forbidden' | 'signed-out' | 'error'>('loading');
  const [message, setMessage] = useState('');

  const load = async () => {
    setState('loading');
    try {
      const me = await api<Me>('/api/v1/auth/me');
      setCsrfToken(me.csrfToken);
      if (me.user.role === 'user') { setState('forbidden'); return; }
      const [audit, users] = await Promise.all([
        api<RawAudit[]>('/api/v1/audit'),
        api<UserLite[]>('/api/v1/users?limit=200').catch(() => [] as UserLite[]),
      ]);
      const names = new Map(users.map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()]));
      setRows(audit.map((r) => ({ ...r, actorName: r.actorId ? names.get(r.actorId) ?? null : null })));
      setState('ready');
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setState('signed-out'); return; }
      setMessage(e instanceof ApiError ? e.code : 'بارگذاری گزارش انجام نشد.');
      setState('error');
    }
  };

  useEffect(() => { void load(); }, []);

  return (
    <main className="audit-page">
      <nav className="audit-back"><a href="/">بازگشت به فضای کاری</a></nav>
      {state === 'loading' && <div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری گزارش…</div>}
      {state === 'signed-out' && <div className="empty-state"><strong>ابتدا وارد شوید</strong><p>برای دیدن گزارش رویدادها، به فضای کاری بروید و وارد شوید.</p></div>}
      {state === 'forbidden' && <div className="empty-state"><strong>دسترسی ندارید</strong><p>گزارش رویدادها فقط برای مدیران قابل مشاهده است.</p></div>}
      {state === 'error' && <div className="notice error">{message} <button className="btn small" onClick={() => void load()}>تلاش دوباره</button></div>}
      {state === 'ready' && <AuditLog rows={rows} onRefresh={() => void load()} />}
    </main>
  );
}
