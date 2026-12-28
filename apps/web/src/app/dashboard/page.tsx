'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, setCsrfToken } from '@/lib/api';
import { AppShell, type Role } from '@/components/app-shell';
import './dashboard-page.css';

// Management dashboard in the new design: totals, daily activity bars, and breakdowns by type and unit.
type Me = { user: { id: string; role: Role; firstName: string; lastName: string; email: string }; csrfToken: string };
type Breakdown = { label: string; count: number };
type Activity = { day: string; uploads: number; downloads: number; shares: number; events: number };
type Report = {
  totals: Record<string, number>;
  byType: Breakdown[];
  byOrgUnit: Breakdown[];
  activity: Activity[];
};
type View =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'forbidden' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; me: Me; report: Report };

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

export default function DashboardPage() {
  const [view, setView] = useState<View>({ kind: 'loading' });

  const load = useCallback(async () => {
    setView({ kind: 'loading' });
    try {
      const me = await api<Me>('/api/v1/auth/me');
      setCsrfToken(me.csrfToken);
      if (me.user.role === 'user') { setView({ kind: 'forbidden' }); return; }
      const to = new Date();
      const from = new Date(to.getTime() - 30 * 86_400_000);
      const report = await api<Report>(`/api/v1/admin/reports?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`);
      setView({ kind: 'ready', me, report });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setView({ kind: 'signed-out' }); return; }
      setView({ kind: 'error', message: e instanceof ApiError ? e.code : 'بارگذاری داشبورد انجام نشد.' });
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const series = useMemo(() => {
    if (view.kind !== 'ready') return [];
    return view.report.activity.slice(-30);
  }, [view]);

  const peak = useMemo(() => {
    return Math.max(1, ...series.map((a) => a.uploads + a.downloads + a.shares));
  }, [series]);

  if (view.kind === 'loading') {
    return <div className="app-standalone"><div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری داشبورد…</div></div>;
  }
  if (view.kind === 'signed-out') {
    return <div className="app-standalone"><div className="empty-state"><strong>ابتدا وارد شوید</strong><p>برای دیدن داشبورد وارد حساب مدیر خود شوید.</p><div className="empty-state-action"><a className="btn primary" href="/login">ورود</a></div></div></div>;
  }
  if (view.kind === 'forbidden') {
    return <div className="app-standalone"><div className="empty-state"><strong>دسترسی ندارید</strong><p>داشبورد مدیریتی فقط برای مدیران قابل مشاهده است.</p></div></div>;
  }
  if (view.kind === 'error') {
    return <div className="app-standalone"><div className="notice error">{view.message} <button className="btn small" onClick={() => void load()}>تلاش دوباره</button></div></div>;
  }

  const { me, report } = view;
  const totals = Object.entries(report.totals);

  return (
    <AppShell
      active="reports"
      title="داشبورد مدیریتی"
      description="خلاصه‌ی فعالیت سامانه در ۳۰ روز گذشته."
      role={me.user.role}
      userName={`${me.user.firstName} ${me.user.lastName}`.trim()}
      userEmail={me.user.email}
      onSignOut={async () => { await api('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined); setCsrfToken(null); window.location.assign('/login'); }}
    >
      <div className="dash-totals">
        {totals.map(([key, value]) => (
          <div className="dash-total" key={key}>
            <span>{TOTAL_LABEL[key] ?? 'شاخص'}</span>
            <strong>{fa(value)}</strong>
          </div>
        ))}
        {totals.length === 0 && <div className="dash-total"><span>شاخص‌ها</span><strong>—</strong></div>}
      </div>

      <section className="dash-card dash-activity">
        <div className="dash-card-head">
          <h3>فعالیت روزانه</h3>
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
    </AppShell>
  );
}
