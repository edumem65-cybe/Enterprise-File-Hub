'use client';
import { useLocale } from '@/components/locale-provider';
import { translate } from '@/lib/i18n';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';

// Scan centre: what is still being uploaded or checked, and what the security checks rejected.
// Data comes only from endpoints that exist on the server:
//  - GET /api/v1/uploads         unfinished upload sessions of the current user
//  - GET /api/v1/uploads/:id     state, offset and verdict of one session
//  - GET /api/v1/quarantine      rejected or pending versions (managers only)

type Session = { sessionId: string; fileName: string; offset: string; size: string; state: string; expiresAt: number };
type Status = { sessionId: string; state: string; offset: string; size: string; fileName: string; versionId: string | null; scanState: string | null; rejectReason: string | null };
type Quarantined = { versionId: string; fileName: string; scanState: string; rejectReason: string | null; sizeBytes: string };

const reasonText: Record<string, string> = {
  infected: 'آلوده (بدافزار شناسایی شد)',
  scan_limit: 'خارج از محدوده‌ی اسکنر (حجم بیش از سقف)',
  integrity_mismatch: 'ناسازگاری صحت فایل (hash با آنچه آپلود شد برابر نیست)',
  scan_failed: 'خطای اسکنر؛ فایل بعد از چند تلاش بررسی نشد',
  blocked_extension: 'نوع فایل مجاز نیست',
  detected_executable: 'فایل اجرایی است (با پسوند جعلی)',
};
const stateText: Record<string, string> = {
  created: 'آماده‌ی ارسال', uploading: 'در حال ارسال', finalizing: 'در حال آماده‌سازی برای بررسی',
  finalized: 'ارسال شد؛ در صف بررسی امنیتی', failed: 'ناموفق', expired: 'منقضی شد', cancelled: 'لغو شد',
};
const scanText: Record<string, string> = {
  quarantined: 'در قرنطینه، در انتظار بررسی', scanning: 'در حال بررسی امنیتی', clean: 'سالم و قابل دانلود',
  rejected: 'رد شده', failed: 'بررسی ناموفق',
};
const fa = (n: number | string, locale: 'fa' | 'en' = 'fa') => new Intl.NumberFormat(locale === 'fa' ? 'fa-IR' : 'en-US').format(Number(n));
const bytes = (n: number | string, locale: 'fa' | 'en' = 'fa') => {
  const v = Number(n);
  if (v < 1024) return `${fa(v, locale)} ${locale === 'fa' ? 'بایت' : 'bytes'}`;
  const units = locale === 'fa' ? ['کیلوبایت', 'مگابایت', 'گیگابایت', 'ترابایت'] : ['KB', 'MB', 'GB', 'TB'];
  let s = v / 1024, i = 0;
  while (s >= 1024 && i < units.length - 1) { s /= 1024; i++; }
  return `${new Intl.NumberFormat(locale === 'fa' ? 'fa-IR' : 'en-US', { maximumFractionDigits: 1 }).format(s)} ${units[i]}`;
};

export function ScanCenter({
  const { locale } = useLocale();
  const t = (value: string) => translate(value, locale); isManager }: { isManager: boolean }) {
  const [sessions, setSessions] = useState<Status[]>([]);
  const [quarantine, setQuarantine] = useState<Quarantined[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const list = await api<Session[]>('/api/v1/uploads');
      const statuses = await Promise.all(list.slice(0, 20).map((s) => api<Status>(`/api/v1/uploads/${s.sessionId}`)));
      setSessions(statuses);
      if (isManager) setQuarantine(await api<Quarantined[]>('/api/v1/quarantine'));
      setError('');
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'بارگذاری اطلاعات اسکن ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }, [isManager]);

  useEffect(() => {
    void load();
    // Poll only while something is still moving: unfinished sessions or a pending verdict.
    const timer = setInterval(() => void load(), 15000);
    return () => clearInterval(timer);
  }, [load]);

  return (
    <div>
      <section className="panel" style={{ marginBottom: 18 }}>
        <div className="panel-head">
          <div>
            <h3>{t("آپلودهای در حال انجام")}</h3>
            <div className="muted">{t("وضعیت سرور برای نشست‌های باز. هر ۱۵ ثانیه به‌روز می‌شود.")}</div>
          </div>
          <button className="btn" onClick={() => void load()}>{t("بروزرسانی")}</button>
        </div>
        {error && <div className="notice error" style={{ margin: 16 }}>{t(error)}</div>}
        <div className="table-wrap">
          <table>
            <thead><tr><th>{t("فایل")}</th><th>{t("وضعیت")}</th><th>{t("پیشرفت")}</th><th>{t("نتیجه‌ی بررسی")}</th></tr></thead>
            <tbody>
              {sessions.map((s) => {
                const pct = Number(s.size) > 0 ? Math.min(100, Math.round((Number(s.offset) / Number(s.size)) * 100)) : 0;
                return (
                  <tr key={s.sessionId}>
                    <td>{s.fileName}</td>
                    <td>{t(stateText[s.state] ?? s.state)}</td>
                    <td style={{ minWidth: 160 }}>
                      <div className="progress" style={{ marginTop: 0 }}><span style={{ width: `${pct}%` }} /></div>
                      <div className="muted">{fa(pct, locale)}{locale === 'fa' ? '٪' : '%'} · {bytes(s.offset, locale)} {locale === 'fa' ? 'از' : 'of'} {bytes(s.size, locale)}</div>
                    </td>
                    <td>
                      {s.scanState ? <span className={`status ${s.scanState === 'clean' ? 'clean' : s.scanState === 'rejected' || s.scanState === 'failed' ? s.scanState : 'pending'}`}>{t(scanText[s.scanState] ?? s.scanState)}</span> : '—'}
                      {s.rejectReason && <div className="muted" style={{ color: 'var(--red)' }}>{t(reasonText[s.rejectReason] ?? s.rejectReason)}</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!loading && !sessions.length && <div className="empty">{t("آپلود فعالی ندارید.")}</div>}
          {loading && <div className="empty">{t("در حال بارگذاری…")}</div>}
        </div>
      </section>

      {isManager && (
        <section className="panel">
          <div className="panel-head">
            <div>
              <h3>{t("قرنطینه و فایل‌های ردشده")}</h3>
              <div className="muted">{t("فقط مشخصات نمایش داده می‌شود؛ این فایل‌ها برای هیچ‌کس قابل دانلود نیستند.")}</div>
            </div>
          </div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>{t("فایل")}</th><th>{t("حجم")}</th><th>{t("وضعیت")}</th><th>{t("دلیل")}</th></tr></thead>
              <tbody>
                {quarantine.map((q) => (
                  <tr key={q.versionId}>
                    <td>{q.fileName}</td>
                    <td>{bytes(q.sizeBytes, locale)}</td>
                    <td><span className={`status ${q.scanState === 'rejected' || q.scanState === 'failed' ? q.scanState : 'pending'}`}>{scanText[q.scanState] ?? q.scanState}</span></td>
                    <td>{q.rejectReason ? (reasonText[q.rejectReason] ?? q.rejectReason) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!quarantine.length && <div className="empty">{t("موردی در قرنطینه نیست.")}</div>}
          </div>
        </section>
      )}
    </div>
  );
}
