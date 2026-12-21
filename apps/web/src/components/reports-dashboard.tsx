'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';

type Report = {
  generatedAt: number; from: number; to: number;
  totals: { activeDocuments: number; activeUsers: number; storageBytes: string; quotaBytes: string; quotaUsagePercent: number | null; uploads: number; downloads: number; shares: number; auditEvents: number; quarantinedVersions: number; reviewBacklog: number; expiringDocuments: number };
  byType: { label: string; count: number }[];
  byOrgUnit: { label: string; count: number }[];
  activity: { day: string; uploads: number; downloads: number; shares: number; events: number }[];
};

const n = (v: number) => new Intl.NumberFormat('fa-IR').format(v);
const b = (v: string) => {
  let size=Number(v);if(!Number.isFinite(size)||size<0)return '—';
  const units=['B','KB','MB','GB','TB'];let i=0;while(size>=1024&&i<units.length-1){size/=1024;i++;}
  return new Intl.NumberFormat('fa-IR',{maximumFractionDigits:1}).format(size)+' '+units[i];
};
const dateValue = (d: Date) => new Date(d.getTime()-d.getTimezoneOffset()*60_000).toISOString().slice(0,10);

export function ReportsDashboard() {
  const today=dateValue(new Date());
  const monthAgo=dateValue(new Date(Date.now()-30*86_400_000));
  const [from,setFrom]=useState(monthAgo);
  const [to,setTo]=useState(today);
  const [data,setData]=useState<Report|null>(null);
  const [error,setError]=useState('');
  const [loading,setLoading]=useState(false);

  const query=useMemo(()=>new URLSearchParams({from:new Date(from+'T00:00:00').toISOString(),to:new Date(to+'T23:59:59').toISOString()}),[from,to]);
  const refresh=useCallback(async()=>{
    setLoading(true);setError('');
    try{setData(await api<Report>('/api/v1/admin/reports?'+query.toString()));}
    catch(e){setError(e instanceof Error?e.message:'دریافت گزارش ناموفق بود');}
    finally{setLoading(false);}
  },[query]);
  useEffect(()=>{void refresh();},[refresh]);
  const exportReport=(format:'xls'|'pdf')=>window.location.assign('/api/v1/admin/reports/export?'+query.toString()+'&format='+format);
  const cards=data?[
    ['اسناد فعال',n(data.totals.activeDocuments)],['کاربران فعال',n(data.totals.activeUsers)],['فضای مصرف‌شده',b(data.totals.storageBytes)],['سهمیه کل',b(data.totals.quotaBytes)],['درصد مصرف سهمیه',data.totals.quotaUsagePercent===null?'—':n(Math.round(data.totals.quotaUsagePercent*10)/10)+'٪'],
    ['آپلودها',n(data.totals.uploads)],['دانلودها',n(data.totals.downloads)],['اشتراک‌ها',n(data.totals.shares)],
    ['رویدادهای حسابرسی',n(data.totals.auditEvents)],['نسخه‌های قرنطینه/ردشده',n(data.totals.quarantinedVersions)],
    ['درخواست‌های تأیید باز',n(data.totals.reviewBacklog)],['اسناد نزدیک انقضا',n(data.totals.expiringDocuments)]
  ]:[];
  return <section className="panel">
    <div className="panel-head"><div><h3>داشبورد مدیریتی و گزارش‌ها</h3><div className="muted">گزارش‌ها بر اساس دامنه دسترسی سازمانی حساب جاری محاسبه می‌شوند.</div></div>
      <div className="actions"><button className="btn" onClick={()=>exportReport('xls')} disabled={!data}>خروجی Excel</button><button className="btn" onClick={()=>exportReport('pdf')} disabled={!data}>خروجی PDF</button></div>
    </div>
    <div className="toolbar" style={{padding:16,borderBottom:'1px solid var(--line)'}}>
      <label className="field">از تاریخ<input className="input" type="date" value={from} onChange={e=>setFrom(e.target.value)} /></label>
      <label className="field">تا تاریخ<input className="input" type="date" value={to} onChange={e=>setTo(e.target.value)} /></label>
      <button className="btn primary" onClick={()=>void refresh()} disabled={loading||!from||!to||from>to}>{loading?'در حال دریافت…':'اعمال فیلتر'}</button>
    </div>
    {error&&<div className="notice error">{error}</div>}
    {!data&&loading&&<div className="empty">در حال محاسبه گزارش‌ها…</div>}
    {data&&<>
      <div className="form-grid" style={{padding:16}}>
        {cards.map(([label,value])=><div key={label} className="panel" style={{padding:14,margin:0}}><div className="muted">{label}</div><strong style={{display:'block',fontSize:21,marginTop:8}}>{value}</strong></div>)}
      </div>
      <div className="form-grid" style={{padding:16}}>
        <div className="panel" style={{padding:14,margin:0}}><h4>اسناد بر اساس نوع</h4><div className="table-wrap"><table><thead><tr><th>نوع سند</th><th>تعداد</th></tr></thead><tbody>{data.byType.map(x=><tr key={x.label}><td>{x.label}</td><td>{n(x.count)}</td></tr>)}</tbody></table>{!data.byType.length&&<div className="muted">داده‌ای وجود ندارد.</div>}</div></div>
        <div className="panel" style={{padding:14,margin:0}}><h4>اسناد بر اساس واحد سازمانی</h4><div className="table-wrap"><table><thead><tr><th>واحد</th><th>تعداد</th></tr></thead><tbody>{data.byOrgUnit.map(x=><tr key={x.label}><td>{x.label}</td><td>{n(x.count)}</td></tr>)}</tbody></table>{!data.byOrgUnit.length&&<div className="muted">داده‌ای وجود ندارد.</div>}</div></div>
      </div>
      <div className="panel" style={{padding:14,margin:16}}><h4>فعالیت روزانه</h4><div className="table-wrap"><table><thead><tr><th>روز</th><th>آپلود</th><th>دانلود</th><th>اشتراک</th><th>کل رویدادها</th></tr></thead><tbody>{data.activity.map(x=><tr key={x.day}><td>{x.day}</td><td>{n(x.uploads)}</td><td>{n(x.downloads)}</td><td>{n(x.shares)}</td><td>{n(x.events)}</td></tr>)}</tbody></table>{!data.activity.length&&<div className="muted">فعالیتی در این بازه ثبت نشده است.</div>}</div></div>
      <div className="muted" style={{padding:'0 16px 16px'}}>آخرین محاسبه: {new Intl.DateTimeFormat('fa-IR',{dateStyle:'medium',timeStyle:'short'}).format(new Date(data.generatedAt))}</div>
    </>}
  </section>;
}
