'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';

// Signed-in devices of the current user only. The server never returns tokens or CSRF secrets; this view shows
// the device label, the address it signed in from and the last activity. Closing the current device signs out here.

type SessionView = {
  id: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  ipAddress: string | null;
  deviceLabel: string | null;
  current: boolean;
};

const when = (ms: number) => new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms));

export function ProfileSessions({ onSignedOut }: { onSignedOut: () => void }) {
  const [sessions, setSessions] = useState<SessionView[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setSessions(await api<SessionView[]>('/api/v1/sessions'));
      setError('');
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'بارگذاری نشست‌ها ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const close = async (s: SessionView) => {
    if (s.current && !window.confirm('این دستگاه (نشست فعلی) بسته شود و از حساب خارج می‌شوید؟')) return;
    if (!s.current && !window.confirm('این دستگاه از حساب خارج شود؟')) return;
    setBusy(true);
    try {
      await api(`/api/v1/sessions/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
      if (s.current) onSignedOut();
      else await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'بستن نشست ناموفق بود.');
    } finally {
      setBusy(false);
    }
  };

  const closeOthers = async () => {
    if (!window.confirm('از همه‌ی دستگاه‌های دیگر خارج شوید؟ این دستگاه فعال می‌ماند.')) return;
    setBusy(true);
    try {
      await api('/api/v1/sessions/revoke-others', { method: 'POST', body: '{}' });
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'خروج از دستگاه‌های دیگر ناموفق بود.');
    } finally {
      setBusy(false);
    }
  };

  const others = sessions.filter((s) => !s.current).length;

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h3>دستگاه‌ها و نشست‌های فعال</h3>
          <div className="muted">فقط نشست‌های خودِ شما نمایش داده می‌شوند.</div>
        </div>
        <button className="btn" disabled={busy || others === 0} onClick={() => void closeOthers()}>خروج از دستگاه‌های دیگر</button>
      </div>
      {error && <div className="notice error" style={{ margin: 16 }}>{error}</div>}
      <div className="table-wrap">
        <table>
          <thead><tr><th>دستگاه</th><th>نشانی ورود</th><th>آخرین فعالیت</th><th>عملیات</th></tr></thead>
          <tbody>
            {sessions.map((s) => (
              <tr key={s.id}>
                <td>{s.deviceLabel ?? 'دستگاه ناشناخته'} {s.current && <span className="status clean">این دستگاه</span>}</td>
                <td dir="ltr">{s.ipAddress ?? '—'}</td>
                <td>{when(s.lastSeenAt)}</td>
                <td><button className="btn small danger" disabled={busy} onClick={() => void close(s)}>{s.current ? 'خروج' : 'بستن نشست'}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && !sessions.length && <div className="empty">نشست فعالی یافت نشد.</div>}
        {loading && <div className="empty">در حال بارگذاری…</div>}
      </div>
    </section>
  );
}
