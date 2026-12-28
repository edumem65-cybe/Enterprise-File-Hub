'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, setCsrfToken } from '@/lib/api';
import { AppShell, type Role } from '@/components/app-shell';
import './scan-v2.css';

// Upload and scan status in the new design. Uses only the endpoints the server already has:
//  GET /api/v1/uploads          unfinished upload sessions of the current user
//  GET /api/v1/uploads/:id      state, offset and verdict of one session
// Refreshes every 15 seconds while the page is open. Quarantine lives on its own page.
type Me = { user: { id: string; role: Role; firstName: string; lastName: string; email: string }; csrfToken: string };
type Session = { sessionId: string; fileName: string; offset: string; size: string; state: string; expiresAt: number };
type Status = { sessionId: string; state: string; offset: string; size: string; fileName: string; versionId: string | null; scanState: string | null; rejectReason: string | null };
type View =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; me: Me };
type Tone = 'ok' | 'wait' | 'bad' | 'idle';

const STATE_TEXT: Record<string, string> = {
  created: 'آماده‌ی ارسال',
  uploading: 'در حال ارسال',
  finalizing: 'در حال آماده‌سازی',
  finalized: 'در صف بررسی امنیتی',
  failed: 'ناموفق',
  expired: 'منقضی شد',
  cancelled: 'لغو شد',
};
const SCAN_TEXT: Record<string, string> = {
  quarantined: 'در قرنطینه، در انتظار بررسی',
  queued: 'در صف بررسی امنیتی',
  scanning: 'در حال بررسی امنیتی',
  clean: 'سالم و قابل دانلود',
  rejected: 'رد شده',
  failed: 'بررسی ناموفق',
};
const REASON_TEXT: Record<string, string> = {
  infected: 'آلوده؛ بدافزار شناسایی شد',
  scan_limit: 'بیش از حجم مجاز اسکنر',
  integrity_mismatch: 'ناسازگاری صحت فایل',
  scan_failed: 'خطای اسکنر پس از چند تلاش',
  blocked_extension: 'نوع فایل مجاز نیست',
  detected_executable: 'فایل اجرایی با پسوند جعلی',
};

const fa = (n: number) => new Intl.NumberFormat('fa-IR').format(Math.round(n));
function bytesText(raw: string | number): string {
  const n = Number(raw);
  if (!Number.isFinite(n)) return '—';
  if (n < 1024) return `${fa(n)} بایت`;
  const units = ['کیلوبایت', 'مگابایت', 'گیگابایت', 'ترابایت'];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 }).format(v)} ${units[i]}`;
}

function toneOf(s: Status): Tone {
  if (s.scanState === 'clean') return 'ok';
  if (s.scanState === 'rejected' || s.scanState === 'failed' || s.state === 'failed') return 'bad';
  if (s.state === 'expired' || s.state === 'cancelled') return 'idle';
  return 'wait';
}

export default function ScanPage() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [rows, setRows] = useState<Status[]>([]);
  const [updated, setUpdated] = useState<number | null>(null);

  const loadRows = useCallback(async () => {
    const list = await api<Session[]>('/api/v1/uploads');
    const statuses = await Promise.all(list.slice(0, 30).map((s) => api<Status>(`/api/v1/uploads/${s.sessionId}`)));
    setRows(statuses);
    setUpdated(Date.now());
  }, []);

  const load = useCallback(async () => {
    setView({ kind: 'loading' });
    try {
      const me = await api<Me>('/api/v1/auth/me');
      setCsrfToken(me.csrfToken);
      await loadRows();
      setView({ kind: 'ready', me });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setView({ kind: 'signed-out' }); return; }
      setView({ kind: 'error', message: e instanceof ApiError ? e.code : 'بارگذاری وضعیت بررسی انجام نشد.' });
    }
  }, [loadRows]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (view.kind !== 'ready') return;
    const timer = setInterval(() => { void loadRows().catch(() => undefined); }, 15000);
    return () => clearInterval(timer);
  }, [view.kind, loadRows]);

  if (view.kind === 'loading') {
    return <div className="app-standalone"><div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری وضعیت بررسی…</div></div>;
  }
  if (view.kind === 'signed-out') {
    return <div className="app-standalone"><div className="empty-state"><strong>ابتدا وارد شوید</strong><p>برای دیدن وضعیت آپلودهای خود وارد حساب شوید.</p><div className="empty-state-action"><a className="btn primary" href="/login">ورود</a></div></div></div>;
  }
  if (view.kind === 'error') {
    return <div className="app-standalone"><div className="notice error">{view.message} <button className="btn small" onClick={() => void load()}>تلاش دوباره</button></div></div>;
  }

  const { me } = view;
  const waiting = rows.filter((r) => toneOf(r) === 'wait').length;
  const clean = rows.filter((r) => toneOf(r) === 'ok').length;
  const bad = rows.filter((r) => toneOf(r) === 'bad').length;

  return (
    <AppShell
      active="scan"
      title="بررسی امنیتی"
      description="وضعیت آپلودهای شما: ارسال، بررسی امنیتی و نتیجه."
      role={me.user.role}
      userName={`${me.user.firstName} ${me.user.lastName}`.trim()}
      userEmail={me.user.email}
      actions={<button className="btn small" onClick={() => void loadRows()}>بروزرسانی</button>}
      onSignOut={async () => { await api('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined); setCsrfToken(null); window.location.assign('/login'); }}
    >
      <div className="scs-summary">
        <div className="scs-stat is-wait"><span>در انتظار</span><strong>{fa(waiting)}</strong></div>
        <div className="scs-stat is-ok"><span>سالم</span><strong>{fa(clean)}</strong></div>
        <div className="scs-stat is-bad"><span>ردشده یا ناموفق</span><strong>{fa(bad)}</strong></div>
      </div>

      <p className="scs-note">
        {updated ? `آخرین بروزرسانی: ${new Intl.DateTimeFormat('fa-IR', { timeStyle: 'short' }).format(new Date(updated))} · هر ۱۵ ثانیه تازه می‌شود` : 'در حال بارگذاری…'}
      </p>

      <div className="scs-card">
        <ul className="scs-list">
          {rows.map((s) => {
            const pct = Number(s.size) > 0 ? Math.min(100, Math.round((Number(s.offset) / Number(s.size)) * 100)) : 0;
            const tone = toneOf(s);
            const verdict = s.scanState ? (SCAN_TEXT[s.scanState] ?? s.scanState) : (STATE_TEXT[s.state] ?? s.state);
            return (
              <li key={s.sessionId} className={`scs-item tone-${tone}`}>
                <span className="scs-dot" aria-hidden="true" />
                <div className="scs-body">
                  <strong>{s.fileName}</strong>
                  <small>{STATE_TEXT[s.state] ?? s.state} · {bytesText(s.offset)} از {bytesText(s.size)}</small>
                  <div className="scs-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`پیشرفت ${s.fileName}`}>
                    <span style={{ width: `${pct}%` }} />
                  </div>
                  {s.rejectReason && <span className="scs-reason">{REASON_TEXT[s.rejectReason] ?? s.rejectReason}</span>}
                </div>
                <div className="scs-verdict">
                  <span className={`scs-pill tone-${tone}`}>{verdict}</span>
                  <small>{fa(pct)}٪</small>
                </div>
              </li>
            );
          })}
        </ul>

        {rows.length === 0 && (
          <div className="scs-empty">
            <span className="scs-empty-icon" aria-hidden="true">⛨</span>
            <strong>آپلود فعالی ندارید</strong>
            <p>وقتی فایلی را بارگذاری کنید، مراحل ارسال و بررسی امنیتی آن اینجا نمایش داده می‌شود.</p>
          </div>
        )}
      </div>
    </AppShell>
  );
}
