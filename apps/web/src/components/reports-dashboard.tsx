'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

type Overview = {
  generatedAt: number;
  activeUsers: number;
  activeFiles: number;
  usedBytes: string;
  openUploads: number;
  queuedScanJobs: number;
  quarantinedVersions: number;
  rejectedVersions: number;
  failedVersions: number;
};

const number = (value: number) => new Intl.NumberFormat('fa-IR').format(value);
const bytes = (value: string) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let size = n;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit += 1; }
  return `${new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 }).format(size)} ${units[unit]}`;
};

export function ReportsDashboard() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try { setData(await api<Overview>('/api/v1/admin/reports/overview')); }
    catch (e) { setError(e instanceof Error ? e.message : 'دریافت گزارش ناموفق بود'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const cards: Array<[string, string]> = data ? [
    ['کاربران فعال', number(data.activeUsers)],
    ['اسناد/فایل‌های فعال', number(data.activeFiles)],
    ['فضای مصرف‌شده', bytes(data.usedBytes)],
    ['آپلودهای باز', number(data.openUploads)],
    ['کارهای اسکن در صف', number(data.queuedScanJobs)],
    ['نسخه‌های قرنطینه', number(data.quarantinedVersions)],
    ['نسخه‌های ردشده', number(data.rejectedVersions)],
    ['نسخه‌های دارای خطای اسکن', number(data.failedVersions)],
  ] : [];

  return <section className="panel">
    <div className="panel-head">
      <div><h3>داشبورد مدیریتی سازمان</h3><div className="muted">نمای کلی عملیاتی؛ این گزارش تجمیعی فقط برای مدیر ارشد سازمان فعال است.</div></div>
      <button className="btn" onClick={() => void refresh()} disabled={loading}>{loading ? 'در حال دریافت…' : 'بروزرسانی گزارش'}</button>
    </div>
    {error && <div className="notice error">{error}</div>}
    {!data && loading && <div className="empty">در حال بارگذاری شاخص‌ها…</div>}
    {data && <>
      <div className="form-grid" style={{ padding: 16 }}>
        {cards.map(([label, value]) => <div key={label} className="panel" style={{ padding: 16, margin: 0 }}>
          <div className="muted">{label}</div><strong style={{ display: 'block', fontSize: 22, marginTop: 8 }}>{value}</strong>
        </div>)}
      </div>
      <div className="muted" style={{ padding: '0 16px 16px' }}>آخرین بروزرسانی: {new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(data.generatedAt))}</div>
    </>}
    <div className="notice" style={{ margin: 16 }}>این نسخه، شاخص‌های عملیاتی سراسری را نمایش می‌دهد. گزارش‌های تفصیلی بر اساس بازه زمانی، واحد سازمانی، کاربر، نوع سند، گردش تأیید و خروجی Excel/PDF هنوز در همین فاز در حال توسعه‌اند.</div>
  </section>;
}
