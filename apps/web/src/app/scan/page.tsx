'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, setCsrfToken } from '@/lib/api';
import { AppShell, type Role } from '@/components/app-shell';
import './scan-page.css';

// Security scan centre in the new design: your uploads in progress and their verdicts, plus the quarantine for managers.
type Me = { user: { id: string; role: Role; firstName: string; lastName: string; email: string }; csrfToken: string };
type Session = { sessionId: string; fileName: string; offset: string; size: string; state: string; expiresAt: number };
type Status = { sessionId: string; state: string; offset: string; size: string; fileName: string; scanState: string | null; rejectReason: string | null };
type QItem = { versionId: string; fileName: string; scanState: string; rejectReason?: string | null; createdAt?: number };
type View =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; me: Me };

const fa = (n: number) => new Intl.NumberFormat('fa-IR').format(n);
const pct = (offset: string, size: string) => {
  const s = Number(size);
  return s > 0 ? Math.min(100, Math.round((Number(offset) / s) * 100)) : 0;
};
const STATE_TEXT: Record<string, string> = {
  created: 'آماده‌ی ارسال',
  uploading: 'در حال ارسال',
  finalizing: 'در حال آماده‌سازی',
  finalized: 'در صف بررسی',
  failed: 'ناموفق',
  expired: 'منقضی شده',
  cancelled: 'لغو شده',
};
const SCAN_TEXT: Record<string, string> = {
  clean: 'سالم',
  queued: 'در صف بررسی',
  scanning: 'در حال بررسی',
  rejected: 'ردشده',
  failed: 'خطای بررسی',
  quarantined: 'قرنطینه',
};
const REASON_TEXT: Record<string, string> = {
  infected: 'آلوده (بدافزار شناسایی شد)',
  scan_limit: 'بیش از حد مجاز اسکنر',
  integrity_mismatch: 'ناسازگاری صحت فایل',
  scan_failed: 'خطای اسکنر پس از چند تلاش',
  blocked_extension: 'نوع فایل مجاز نیست',
  detected_executable: 'فایل اجرایی با پسوند جعلی',
};

export default function ScanPage() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [statuses, setStatuses] = useState<Status[]>([]);
  const [quarantine, setQuarantine] = useState<QItem[]>([]);
  const [busy, setBusy] = useState(false);

  const loadStatuses = useCallback(async () => {
    const list = await api<Session[]>('/api/v1/uploads');
    const rows = await Promise.all(list.slice(0, 20).map((s) => api<Status>(`/api/v1/uploads/${s.sessionId}`)));
    setStatuses(rows);
  }, []);

  const load = useCallback(async () => {
    setView({ kind: 'loading' });
    try {
      const me = await api<Me>('/api/v1/auth/me');
      setCsrfToken(me.csrfToken);
      await loadStatuses();
      if (me.user.role !== 'user') setQuarantine(await api<QItem[]>('/api/v1/quarantine'));
      setView({ kind: 'ready', me });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setView({ kind: 'signed-out' }); return; }
      setView({ kind: 'error', message: e instanceof ApiError ? e.code : 'بارگذاری بررسی امنیتی انجام نشد.' });
    }
  }, [loadStatuses]);

  useEffect(() => { void load(); }, [load]);

  // Refresh while something is still moving through the pipeline.
  useEffect(() => {
    if (view.kind !== 'ready') return;
    const moving = statuses.some((s) => ['uploading', 'finalizing', 'finalized'].includes(s.state) || s.scanState === 'queued' || s.scanState === 'scanning');
    if (!moving) return;
    setBusy(true);
    const timer = setInterval(() => { void loadStatuses().finally(() => setBusy(false)); }, 15000);
    return () => { clearInterval(timer); setBusy(false); };
  }, [view.kind, statuses, loadStatuses]);

  const counts = useMemo(() => ({
    active: statuses.filter((s) => ['created', 'uploading', 'finalizing'].includes(s.state)).length,
    checking: statuses.filter((s) => s.scanState === 'queued' || s.scanState === 'scanning' || s.state === 'finalized').length,
    clean: statuses.filter((s) => s.scanState === 'clean').length,
    blocked: statuses.filter((s) => s.scanState === 'rejected' || s.scanState === 'failed').length,
  }), [statuses]);

  if (view.kind === 'loading') {
    return <div className="app-standalone"><div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری بررسی امنیتی…</div></div>;
  }
  if (view.kind === 'signed-out') {
    return <div className="app-standalone"><div className="empty-state"><strong>ابتدا وارد شوید</strong><p>برای دیدن وضعیت بررسی امنیتی وارد حساب خود شوید.</p><div className="empty-state-action"><a className="btn primary" href="/login">ورود</a></div></div></div>;
  }
  if (view.kind === 'error') {
    return <div className="app-standalone"><div className="notice error">{view.message} <button className="btn small" onClick={() => void load()}>تلاش دوباره</button></div></div>;
  }

  const { me } = view;
  const isManager = me.user.role !== 'user';

  return (
    <AppShell
      active="scan"
      title="بررسی امنیتی"
      description="وضعیت آپلودهای شما در مسیر بررسی امنیتی."
      role={me.user.role}
      userName={`${me.user.firstName} ${me.user.lastName}`.trim()}
      userEmail={me.user.email}
      onSignOut={async () => { await api('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined); setCsrfToken(null); window.location.assign('/login'); }}
      actions={<button className="btn small" onClick={() => { setBusy(true); void loadStatuses().finally(() => setBusy(false)); }} disabled={busy}>بروزرسانی</button>}
    >
      <div className="scan-summary">
        <div className="scan-stat"><span>در حال ارسال</span><strong>{fa(counts.active)}</strong></div>
        <div className="scan-stat"><span>در حال بررسی</span><strong>{fa(counts.checking)}</strong></div>
        <div className="scan-stat is-good"><span>سالم</span><strong>{fa(counts.clean)}</strong></div>
        <div className="scan-stat is-bad"><span>ردشده یا ناموفق</span><strong>{fa(counts.blocked)}</strong></div>
      </div>

      <section className="scan-card">
        <div className="scan-card-head"><h3>آپلودهای شما</h3></div>
        <ul className="scan-list">
          {statuses.map((s) => (
            <li key={s.sessionId} className="scan-item">
              <div className="scan-body">
                <strong>{s.fileName}</strong>
                <div className="scan-progress" role="progressbar" aria-valuenow={pct(s.offset, s.size)} aria-valuemin={0} aria-valuemax={100}>
                  <span style={{ width: `${pct(s.offset, s.size)}%` }} />
                </div>
                <small>{STATE_TEXT[s.state] ?? s.state} · {fa(pct(s.offset, s.size))}٪</small>
                {s.rejectReason && <small className="scan-reason">{REASON_TEXT[s.rejectReason] ?? s.rejectReason}</small>}
              </div>
              {s.scanState && <span className={`scan-pill pill-${s.scanState}`}>{SCAN_TEXT[s.scanState] ?? s.scanState}</span>}
            </li>
          ))}
        </ul>
        {statuses.length === 0 && (
          <div className="scan-empty">
            <span className="scan-empty-icon" aria-hidden="true">⛨</span>
            <strong>آپلود فعالی ندارید</strong>
            <p>فایل‌هایی که بارگذاری کنید، اینجا تا پایان بررسی امنیتی نمایش داده می‌شوند.</p>
          </div>
        )}
      </section>

      {isManager && (
        <section className="scan-card">
          <div className="scan-card-head"><h3>قرنطینه</h3><span className="scan-note">فقط اطلاعات؛ این فایل‌ها قابل دریافت نیستند.</span></div>
          <ul className="scan-list">
            {quarantine.map((q) => (
              <li key={q.versionId} className="scan-item">
                <div className="scan-body">
                  <strong>{q.fileName}</strong>
                  <small className="scan-reason">{q.rejectReason ? (REASON_TEXT[q.rejectReason] ?? q.rejectReason) : 'دلیل ثبت نشده'}</small>
                </div>
                <span className={`scan-pill pill-${q.scanState}`}>{SCAN_TEXT[q.scanState] ?? q.scanState}</span>
              </li>
            ))}
          </ul>
          {quarantine.length === 0 && <div className="scan-empty"><span className="scan-empty-icon is-good" aria-hidden="true">✓</span><strong>موردی در قرنطینه نیست</strong></div>}
        </section>
      )}
    </AppShell>
  );
}
