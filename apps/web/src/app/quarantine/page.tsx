'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, setCsrfToken } from '@/lib/api';
import { AppShell, type Role } from '@/components/app-shell';
import './quarantine-page.css';

// Quarantine in the new design. Managers see files that failed or were rejected by the security scan.
// Metadata only: quarantined files are never downloadable from here.
type Me = { user: { id: string; role: Role; firstName: string; lastName: string; email: string }; csrfToken: string };
type QItem = {
  versionId: string;
  fileId: string;
  fileName: string;
  scanState: string;
  rejectReason?: string | null;
  createdAt?: number;
  sizeBytes?: string;
};
type View =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'forbidden' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; me: Me };

const REASON_TEXT: Record<string, string> = {
  infected: 'آلوده (بدافزار شناسایی شد)',
  scan_limit: 'بیش از حد مجاز اسکنر',
  integrity_mismatch: 'ناسازگاری صحت فایل',
  scan_failed: 'خطای اسکنر پس از چند تلاش',
  blocked_extension: 'نوع فایل مجاز نیست',
  detected_executable: 'فایل اجرایی با پسوند جعلی',
};
const STATE_TEXT: Record<string, string> = {
  rejected: 'ردشده',
  failed: 'ناموفق',
  quarantined: 'در قرنطینه',
  scanning: 'در حال بررسی',
};
const fa = (n: number) => new Intl.NumberFormat('fa-IR').format(n);
const when = (ms?: number) => (ms ? new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms)) : '—');

export default function QuarantinePage() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [items, setItems] = useState<QItem[]>([]);
  const [query, setQuery] = useState('');
  const [reason, setReason] = useState('all');

  const load = useCallback(async () => {
    setView({ kind: 'loading' });
    try {
      const me = await api<Me>('/api/v1/auth/me');
      setCsrfToken(me.csrfToken);
      if (me.user.role === 'user') { setView({ kind: 'forbidden' }); return; }
      setItems(await api<QItem[]>('/api/v1/quarantine'));
      setView({ kind: 'ready', me });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setView({ kind: 'signed-out' }); return; }
      setView({ kind: 'error', message: e instanceof ApiError ? e.code : 'بارگذاری قرنطینه انجام نشد.' });
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const reasons = useMemo(() => {
    const set = new Set<string>();
    items.forEach((i) => { if (i.rejectReason) set.add(i.rejectReason); });
    return [...set];
  }, [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((i) => {
      if (reason !== 'all' && i.rejectReason !== reason) return false;
      if (!q) return true;
      return i.fileName.toLowerCase().includes(q);
    });
  }, [items, query, reason]);

  const infected = items.filter((i) => i.rejectReason === 'infected').length;

  if (view.kind === 'loading') {
    return <div className="app-standalone"><div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری قرنطینه…</div></div>;
  }
  if (view.kind === 'signed-out') {
    return <div className="app-standalone"><div className="empty-state"><strong>ابتدا وارد شوید</strong><p>برای دیدن قرنطینه وارد حساب مدیر خود شوید.</p><div className="empty-state-action"><a className="btn primary" href="/login">ورود</a></div></div></div>;
  }
  if (view.kind === 'forbidden') {
    return <div className="app-standalone"><div className="empty-state"><strong>دسترسی ندارید</strong><p>قرنطینه فقط برای مدیران قابل مشاهده است.</p></div></div>;
  }
  if (view.kind === 'error') {
    return <div className="app-standalone"><div className="notice error">{view.message} <button className="btn small" onClick={() => void load()}>تلاش دوباره</button></div></div>;
  }

  const { me } = view;

  return (
    <AppShell
      active="quarantine"
      title="قرنطینه"
      description="فایل‌هایی که بررسی امنیتی را نگذرانده‌اند. این فایل‌ها قابل دانلود نیستند."
      role={me.user.role}
      userName={`${me.user.firstName} ${me.user.lastName}`.trim()}
      userEmail={me.user.email}
      onSignOut={async () => { await api('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined); setCsrfToken(null); window.location.assign('/login'); }}
    >
      <div className="quar-summary">
        <div className="quar-stat is-alert"><span>کل موارد</span><strong>{fa(items.length)}</strong></div>
        <div className="quar-stat"><span>آلوده</span><strong>{fa(infected)}</strong></div>
        <div className="quar-stat"><span>سایر دلایل</span><strong>{fa(items.length - infected)}</strong></div>
      </div>

      <div className="quar-card">
        <div className="quar-tools">
          <input
            className="quar-search"
            type="search"
            placeholder="جست‌وجو با نام فایل"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="جست‌وجو در قرنطینه"
          />
          <select className="quar-select" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="فیلتر دلیل">
            <option value="all">همه‌ی دلایل</option>
            {reasons.map((r) => <option key={r} value={r}>{REASON_TEXT[r] ?? r}</option>)}
          </select>
        </div>

        <ul className="quar-list">
          {filtered.map((item) => (
            <li key={item.versionId} className="quar-item">
              <span className={item.rejectReason === 'infected' ? 'quar-icon is-danger' : 'quar-icon'} aria-hidden="true">⚑</span>
              <div className="quar-body">
                <strong>{item.fileName}</strong>
                <span className="quar-reason">{item.rejectReason ? (REASON_TEXT[item.rejectReason] ?? item.rejectReason) : 'دلیل ثبت نشده'}</span>
                <small>ثبت شده در {when(item.createdAt)}</small>
              </div>
              <span className={`quar-state state-${item.scanState}`}>{STATE_TEXT[item.scanState] ?? item.scanState}</span>
            </li>
          ))}
        </ul>

        {filtered.length === 0 && (
          <div className="quar-empty">
            <span className="quar-empty-icon" aria-hidden="true">✓</span>
            <strong>{items.length === 0 ? 'موردی در قرنطینه نیست' : 'موردی با این فیلتر پیدا نشد'}</strong>
            <p>{items.length === 0 ? 'همه‌ی فایل‌های بارگذاری‌شده بررسی امنیتی را گذرانده‌اند.' : 'فیلتر یا جست‌وجو را تغییر دهید.'}</p>
          </div>
        )}
      </div>
    </AppShell>
  );
}
