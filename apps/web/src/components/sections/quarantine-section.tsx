'use client';

import { useMemo, useState, useEffect } from 'react';
import { api, ApiError } from '@/lib/api';
import '@/app/quarantine/quarantine-page.css';

// "Quarantine" section for managers: files that failed or were rejected by the security scan.
// Metadata only: quarantined files are never downloadable from here.
// Renders only the section body; the dashboard shell provides the frame and the navigation.

type QItem = {
  versionId: string;
  fileId: string;
  fileName: string;
  scanState: string;
  rejectReason?: string | null;
  createdAt?: number;
};

const REASON_TEXT: Record<string, string> = {
  infected: 'آلوده (بدافزار شناسایی شد)',
  scan_limit: 'بیش از حد مجاز اسکنر',
  integrity_mismatch: 'ناسازگاری صحت فایل',
  scan_failed: 'خطای اسکنر پس از چند تلاش',
  blocked_extension: 'نوع فایل مجاز نیست',
  detected_executable: 'فایل اجرایی با پسوند جعلی',
};
const STATE_TEXT: Record<string, string> = { rejected: 'ردشده', failed: 'ناموفق', quarantined: 'در قرنطینه', scanning: 'در حال بررسی' };
const fa = (n: number) => new Intl.NumberFormat('fa-IR').format(n);
const when = (ms?: number) => (ms ? new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms)) : '—');

export function QuarantineSection() {
  const [items, setItems] = useState<QItem[]>([]);
  const [query, setQuery] = useState('');
  const [reason, setReason] = useState('all');
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    api<QItem[]>('/api/v1/quarantine')
      .then((rows) => { setItems(rows); setLoaded(true); })
      .catch((e) => setError(e instanceof ApiError ? e.code : 'بارگذاری قرنطینه انجام نشد.'));
  }, []);

  const reasons = useMemo(() => {
    const set = new Set<string>();
    items.forEach((i) => { if (i.rejectReason) set.add(i.rejectReason); });
    return [...set];
  }, [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((i) => {
      if (reason !== 'all' && i.rejectReason !== reason) return false;
      return !q || i.fileName.toLowerCase().includes(q);
    });
  }, [items, query, reason]);

  const infected = items.filter((i) => i.rejectReason === 'infected').length;

  if (error) return <div className="notice error">{error}</div>;
  if (!loaded) return <div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری قرنطینه…</div>;

  return (
    <section className="quar-section" aria-label="قرنطینه">
      <div className="quar-summary">
        <div className="quar-stat is-alert"><span>کل موارد</span><strong>{fa(items.length)}</strong></div>
        <div className="quar-stat"><span>آلوده</span><strong>{fa(infected)}</strong></div>
        <div className="quar-stat"><span>سایر دلایل</span><strong>{fa(items.length - infected)}</strong></div>
      </div>

      <div className="quar-card">
        <div className="quar-tools">
          <input className="quar-search" type="search" placeholder="جست‌وجو با نام فایل" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="جست‌وجو در قرنطینه" />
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
    </section>
  );
}
