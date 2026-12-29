'use client';

import { useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import '@/app/dashboard/dashboard-page.css';

// "Dashboard and statistics" section for managers: totals, daily activity, breakdowns by document type and unit.
// Renders only the section body; the dashboard shell provides the frame and the navigation.

type Breakdown = { label: string; count: number };
type Activity = { day: string; uploads: number; downloads: number; shares: number; events: number };
type Report = { totals: Record<string, number>; byType: Breakdown[]; byOrgUnit: Breakdown[]; activity: Activity[] };

const fa = (n: number) => new Intl.NumberFormat('fa-IR').format(Math.round(n));
const dayLabel = (iso: string) => new Intl.DateTimeFormat('fa-IR', { month: 'short', day: 'numeric' }).format(new Date(iso));

const TOTAL_LABEL: Record<string, string> = {
  uploads: 'بارگذاری‌ها',
  downloads: 'دانلودها',
  shares: 'اشتراک‌ها',
  documents: 'اسناد',
  users: 'کاربران فعال',
  events: 'رویدادها',
};

function Bars({ items }: { items: Breakdown[] }) {
  const max = Math.max(1, ...items.map((i) => i.count));
  return (
    <ul className="dash-bars">
      {items.map((i) => (
        <li key={i.label}>
          <div className="dash-bar-head"><span>{i.label}</span><strong>{fa(i.count)}</strong></div>
          <div className="dash-bar-track"><span style={{ width: `${Math.round((i.count / max) * 100)}%` }} /></div>
        </li>
      ))}
    </ul>
  );
}

export function ReportsSection() {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const to = new Date();
    const from = new Date(to.getTime() - 30 * 86_400_000);
    api<Report>(`/api/v1/admin/reports?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`)
      .then(setReport)
      .catch((e) => setError(e instanceof ApiError ? e.code : 'بارگذاری داشبورد انجام نشد.'));
  }, []);

  const series = useMemo(() => (report ? report.activity.slice(-30) : []), [report]);
  const peak = useMemo(() => Math.max(1, ...series.map((a) => a.uploads + a.downloads + a.shares)), [series]);

  if (error) return <div className="notice error">{error}</div>;
  if (!report) return <div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری داشبورد…</div>;

  const totals = Object.entries(report.totals);

  return (
    <section className="dash-section" aria-label="داشبورد و آمار">
      <div className="dash-totals">
        {totals.map(([key, value]) => (
          <div className="dash-total" key={key}>
            <span>{TOTAL_LABEL[key] ?? 'شاخص'}</span>
            <strong>{fa(value)}</strong>
          </div>
        ))}
      </div>

      <section className="dash-card dash-activity">
        <div className="dash-card-head">
          <h3>فعالیت روزانه (۳۰ روز)</h3>
          <div className="dash-legend" aria-hidden="true">
            <span><i className="dot-up" /> بارگذاری</span>
            <span><i className="dot-down" /> دانلود</span>
            <span><i className="dot-share" /> اشتراک</span>
          </div>
        </div>
        {series.length === 0 ? (
          <div className="dash-empty">هنوز فعالیتی در این بازه ثبت نشده است.</div>
        ) : (
          <div className="dash-chart" role="img" aria-label="نمودار فعالیت روزانه">
            {series.map((a) => {
              const total = a.uploads + a.downloads + a.shares;
              const h = Math.max(4, Math.round((total / peak) * 100));
              return (
                <div className="dash-col" key={a.day} title={`${dayLabel(a.day)}: ${fa(total)} فعالیت`}>
                  <div className="dash-col-bar" style={{ height: `${h}%` }}>
                    <span className="seg seg-up" style={{ flexGrow: a.uploads || 0 }} />
                    <span className="seg seg-down" style={{ flexGrow: a.downloads || 0 }} />
                    <span className="seg seg-share" style={{ flexGrow: a.shares || 0 }} />
                  </div>
                  <span className="dash-col-label">{dayLabel(a.day)}</span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <div className="dash-grid">
        <section className="dash-card">
          <div className="dash-card-head"><h3>انواع سند</h3></div>
          {report.byType.length ? <Bars items={report.byType} /> : <div className="dash-empty">داده‌ای نیست.</div>}
        </section>
        <section className="dash-card">
          <div className="dash-card-head"><h3>واحدهای سازمانی</h3></div>
          {report.byOrgUnit.length ? <Bars items={report.byOrgUnit} /> : <div className="dash-empty">داده‌ای نیست.</div>}
        </section>
      </div>
    </section>
  );
}
