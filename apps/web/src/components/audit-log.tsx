'use client';

import { useMemo, useState } from 'react';
import { AUDIT_ACTIONS, CATEGORY_LABEL, OUTCOME_LABEL, RESOURCE_LABEL, actionInfo, dayGroup, shortId, timeAgo, type AuditCategory } from '@/lib/labels';

export type AuditRow = {
  id: string;
  action: string;
  actorId: string | null;
  actorName?: string | null;
  resourceType: string | null;
  resourceId: string | null;
  at: number;
  outcome: string;
};

type Filter = 'all' | AuditCategory;

const dt = (at: number) => new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(at));

export function AuditLog({ rows, onRefresh }: { rows: AuditRow[]; onRefresh?: () => void }) {
  const [category, setCategory] = useState<Filter>('all');
  const [outcome, setOutcome] = useState<'all' | 'success' | 'denied' | 'error'>('all');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      const info = actionInfo(r.action);
      if (category !== 'all' && info.category !== category) return false;
      if (outcome !== 'all' && r.outcome !== outcome) return false;
      if (!q) return true;
      const haystack = [info.label, info.verb, r.actorName ?? '', r.resourceId ?? '', r.actorId ?? ''].join(' ').toLowerCase();
      return haystack.includes(q);
    });
  }, [rows, category, outcome, query]);

  const groups = useMemo(() => {
    const map = new Map<string, AuditRow[]>();
    for (const r of filtered) {
      const key = dayGroup(r.at);
      map.set(key, [...(map.get(key) ?? []), r]);
    }
    return [...map.entries()];
  }, [filtered]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: rows.length };
    for (const r of rows) {
      const cat = actionInfo(r.action).category;
      c[cat] = (c[cat] ?? 0) + 1;
    }
    return c;
  }, [rows]);

  const categories: Filter[] = ['all', 'access', 'files', 'sharing', 'admin', 'system'];

  return (
    <section className="audit" aria-label="گزارش رویدادها">
      <header className="page-intro">
        <div>
          <h2>گزارش رویدادها</h2>
          <p>هر کاری که در سامانه انجام شده، همین‌جا ثبت می‌شود. این گزارش قابل ویرایش نیست.</p>
        </div>
        {onRefresh && <button className="btn" onClick={onRefresh}>بروزرسانی</button>}
      </header>

      <div className="audit-tools">
        <div className="chips" role="tablist" aria-label="دسته‌بندی">
          {categories.map((c) => (
            <button
              key={c}
              role="tab"
              aria-selected={category === c}
              className={category === c ? 'chip active' : 'chip'}
              onClick={() => setCategory(c)}
            >
              {CATEGORY_LABEL[c]} <span className="chip-count">{counts[c] ?? 0}</span>
            </button>
          ))}
        </div>
        <div className="audit-filters">
          <input
            className="input search"
            type="search"
            placeholder="جست‌وجو در نام کاربر، فایل یا عملیات"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="جست‌وجو در رویدادها"
          />
          <select className="input" value={outcome} onChange={(e) => setOutcome(e.target.value as typeof outcome)} aria-label="نتیجه">
            <option value="all">همه‌ی نتایج</option>
            <option value="success">انجام شد</option>
            <option value="denied">رد شد</option>
            <option value="error">خطا</option>
          </select>
        </div>
      </div>

      {groups.length === 0 && (
        <div className="empty-state">
          <div className="empty-state-icon" aria-hidden="true">◌</div>
          <strong>رویدادی با این فیلتر پیدا نشد</strong>
          <p>فیلتر یا جست‌وجو را تغییر دهید تا رویدادهای بیشتری دیده شوند.</p>
        </div>
      )}

      {groups.map(([day, items]) => (
        <div className="audit-day" key={day}>
          <h3 className="audit-day-title">{day} <span className="muted">{items.length} رویداد</span></h3>
          <ol className="audit-list">
            {items.map((r) => {
              const info = actionInfo(r.action);
              const outcomeInfo = OUTCOME_LABEL[r.outcome] ?? { label: r.outcome, tone: 'warn' as const };
              const actor = r.actorName || (r.actorId ? `کاربر ${shortId(r.actorId)}` : 'سامانه');
              const target = r.resourceType
                ? `${RESOURCE_LABEL[r.resourceType] ?? 'مورد'} ${shortId(r.resourceId)}`
                : null;
              return (
                <li className="audit-item" key={r.id}>
                  <span className={`audit-dot tone-${outcomeInfo.tone}`} aria-hidden="true" />
                  <div className="audit-body">
                    <p className="audit-sentence"><strong>{actor}</strong> {info.verb}{target ? <span className="audit-target"> · {target}</span> : null}</p>
                    <p className="audit-meta">
                      <span>{info.label}</span>
                      <span className={`audit-outcome tone-${outcomeInfo.tone}`}>{outcomeInfo.label}</span>
                    </p>
                  </div>
                  <time className="audit-time" dateTime={new Date(r.at).toISOString()} title={dt(r.at)}>{timeAgo(r.at)}</time>
                </li>
              );
            })}
          </ol>
        </div>
      ))}
      <p className="audit-foot">{AUDIT_ACTIONS ? '' : ''}برای بررسی سلامت زنجیره‌ی گزارش، از بخش مدیریت استفاده کنید.</p>
    </section>
  );
}
