'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { Icon } from '@/components/icons';
import '@/app/library/dashboard/library-dashboard.css';
import '@/components/item-actions.css';

// "Public library" section. Shows the publications the viewer may see (the server decides the scope), with
// confirmation, category change and withdrawal for each. Category definition lives in its own section.
// Renders only the section body; the dashboard shell provides the frame and the navigation.

type Role = 'user' | 'region_manager' | 'super_admin';
type Pub = {
  id: string;
  categoryId: string;
  targetKind: 'file' | 'folder';
  targetId: string;
  name: string;
  publisherId: string;
  status: 'pending' | 'approved' | 'rejected';
  publishedAt: number;
  confirmedAt: number | null;
  unpublishedAt: number | null;
};
type Category = { id: string; parentId: string | null; name: string; sortOrder: number };
type Stat = { publicationId: string; views: number; downloads: number };
type StatusFilter = 'all' | 'pending' | 'approved';

const fa = (n: number) => new Intl.NumberFormat('fa-IR').format(n);
const dateText = (ms: number | null) => (ms ? new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms)) : '—');
const STATUS_TEXT: Record<string, string> = { pending: 'در انتظار تأیید امنیتی', approved: 'تأییدشده', rejected: 'ردشده' };

// Flattens the category tree (breadth-first, bounded) into "level / branch / subject" paths for the category picker.
async function categoryPaths(): Promise<{ id: string; path: string }[]> {
  const out: { id: string; path: string }[] = [];
  const queue: { id: string | null; path: string }[] = [{ id: null, path: '' }];
  while (queue.length > 0 && out.length < 300) {
    const cur = queue.shift();
    if (!cur) break;
    const kids = await api<Category[]>(cur.id ? `/api/v1/library/categories?parent=${encodeURIComponent(cur.id)}` : '/api/v1/library/categories');
    for (const k of kids) {
      const path = cur.path ? `${cur.path} / ${k.name}` : k.name;
      out.push({ id: k.id, path });
      queue.push({ id: k.id, path });
    }
  }
  return out;
}

export function PublicationsSection({ role, userId }: { role: Role; userId: string }) {
  const [pubs, setPubs] = useState<Pub[]>([]);
  const [stats, setStats] = useState<Stat[]>([]);
  const [paths, setPaths] = useState<{ id: string; path: string }[]>([]);
  const [scope, setScope] = useState<'mine' | 'all'>(role === 'user' ? 'mine' : 'all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<{ pubId: string; categoryId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async (nextScope: 'mine' | 'all') => {
    setPubs(await api<Pub[]>(`/api/v1/library/publications?scope=${nextScope}`));
    const now = Date.now();
    setStats(await api<Stat[]>(`/api/v1/library/stats?from=${encodeURIComponent(new Date(now - 30 * 86_400_000).toISOString())}&to=${encodeURIComponent(new Date(now).toISOString())}`));
    setLoaded(true);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        await load(scope);
        setPaths(await categoryPaths());
      } catch (e) {
        setError(e instanceof ApiError ? e.code : 'بارگذاری انتشارها انجام نشد.');
      }
    })();
  }, [load, scope]);

  const statOf = useMemo(() => new Map(stats.map((s) => [s.publicationId, s])), [stats]);
  const pathOf = useMemo(() => new Map(paths.map((p) => [p.id, p.path])), [paths]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return pubs
      .filter((p) => (scope === 'mine' ? p.publisherId === userId : true))
      .filter((p) => (statusFilter === 'all' ? true : p.status === statusFilter))
      .filter((p) => !q || p.name.toLowerCase().includes(q) || (pathOf.get(p.categoryId) ?? '').toLowerCase().includes(q));
  }, [pubs, scope, statusFilter, query, userId, pathOf]);

  const run = async (work: () => Promise<unknown>, ok: string) => {
    setBusy(true); setNotice(null);
    try {
      await work();
      await load(scope);
      setNotice({ kind: 'success', text: ok });
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof ApiError ? e.code : 'عملیات انجام نشد.' });
    } finally {
      setBusy(false);
    }
  };

  const confirm = (p: Pub) => void run(() => api(`/api/v1/library/publications/${p.id}/confirm`, { method: 'POST', body: '{}' }), 'انتشار تأیید شد');

  const withdraw = (p: Pub) => {
    if (!window.confirm(`«${p.name || 'این مورد'}» از انتشار عمومی برداشته شود؟`)) return;
    void run(() => api(`/api/v1/library/publications/${p.id}`, { method: 'DELETE' }), 'از انتشار عمومی برداشته شد');
  };

  const saveCategory = () => {
    if (!editing) return;
    const { pubId, categoryId } = editing;
    void run(async () => {
      await api(`/api/v1/library/publications/${pubId}`, { method: 'PATCH', body: JSON.stringify({ categoryId }) });
      setEditing(null);
    }, 'دسته‌بندی به‌روز شد');
  };

  const totalViews = visible.reduce((sum, p) => sum + (statOf.get(p.id)?.views ?? 0), 0);
  const totalDownloads = visible.reduce((sum, p) => sum + (statOf.get(p.id)?.downloads ?? 0), 0);
  const pending = visible.filter((p) => p.status === 'pending').length;

  if (error) return <div className="notice error">{error}</div>;
  if (!loaded) return <div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری انتشارها…</div>;

  return (
    <section className="ld-section" aria-label="انتشار عمومی">
      <div className="pb-head">
        <p className="muted" style={{ margin: 0 }}>
          انتشارها پس از تأیید امنیتی در <a href="/library" target="_blank" rel="noreferrer">کتابخانه‌ی عمومی</a> دیده می‌شوند.
        </p>
      </div>

      {notice && <div className={notice.kind === 'error' ? 'notice error' : 'notice success'}>{notice.text}</div>}

      <div className="ld-summary">
        <div className="ld-stat"><span>انتشارها</span><strong>{fa(visible.length)}</strong></div>
        <div className="ld-stat"><span>بازدید (۳۰ روز)</span><strong>{fa(totalViews)}</strong></div>
        <div className="ld-stat"><span>دانلود (۳۰ روز)</span><strong>{fa(totalDownloads)}</strong></div>
        <div className="ld-stat is-wait"><span>در انتظار تأیید</span><strong>{fa(pending)}</strong></div>
      </div>

      <div className="pb-toolbar">
        {role !== 'user' && (
          <div className="ld-scope" role="group" aria-label="دامنه‌ی نمایش">
            <button type="button" className={scope === 'all' ? 'is-on' : ''} aria-pressed={scope === 'all'} onClick={() => setScope('all')}>همه‌ی موارد قابل‌دید</button>
            <button type="button" className={scope === 'mine' ? 'is-on' : ''} aria-pressed={scope === 'mine'} onClick={() => setScope('mine')}>انتشارهای من</button>
          </div>
        )}
        <div className="ld-scope" role="group" aria-label="وضعیت">
          <button type="button" className={statusFilter === 'all' ? 'is-on' : ''} aria-pressed={statusFilter === 'all'} onClick={() => setStatusFilter('all')}>همه</button>
          <button type="button" className={statusFilter === 'pending' ? 'is-on' : ''} aria-pressed={statusFilter === 'pending'} onClick={() => setStatusFilter('pending')}>در انتظار</button>
          <button type="button" className={statusFilter === 'approved' ? 'is-on' : ''} aria-pressed={statusFilter === 'approved'} onClick={() => setStatusFilter('approved')}>تأییدشده</button>
        </div>
        <label className="ui-search pb-search">
          <Icon name="search" size={16} />
          <input type="search" placeholder="جست‌وجو در نام یا دسته‌بندی" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="جست‌وجو در انتشارها" />
        </label>
      </div>

      <div className="ld-card">
        <ul className="ld-list">
          {visible.map((p) => {
            const s = statOf.get(p.id);
            const canEdit = true;
            return (
              <li key={p.id} className="ld-row pb-row">
                <div className="ld-body">
                  <strong>{p.name || (p.targetKind === 'folder' ? 'پوشه' : 'فایل')}</strong>
                  <small>دسته‌بندی: {pathOf.get(p.categoryId) ?? 'نامشخص'}</small>
                  <small>منتشر شده: {dateText(p.publishedAt)}{p.confirmedAt ? ` · تأیید: ${dateText(p.confirmedAt)}` : ''}</small>
                  <small>بازدید {fa(s?.views ?? 0)} · دانلود {fa(s?.downloads ?? 0)}</small>
                </div>
                <span className={`ld-pill tone-${p.status}`}>{STATUS_TEXT[p.status] ?? p.status}</span>
                <div className="pb-actions">
                  {p.status === 'pending' && (
                    <button type="button" className="btn small primary" disabled={busy} onClick={() => confirm(p)}>
                      <Icon name="publish" size={15} /> تأیید امنیتی
                    </button>
                  )}
                  {canEdit && (
                    <button type="button" className="btn small" disabled={busy} onClick={() => setEditing({ pubId: p.id, categoryId: p.categoryId })}>
                      <Icon name="edit" size={15} /> ویرایش دسته‌بندی
                    </button>
                  )}
                  <button type="button" className="btn small danger" disabled={busy} onClick={() => withdraw(p)}>
                    <Icon name="x" size={15} /> حذف از انتشار
                  </button>
                </div>
                {editing?.pubId === p.id && (
                  <div className="ld-edit">
                    <select className="ld-input" value={editing.categoryId} onChange={(e) => setEditing({ pubId: p.id, categoryId: e.target.value })} aria-label="دسته‌بندی جدید">
                      {paths.map((c) => <option key={c.id} value={c.id}>{c.path}</option>)}
                    </select>
                    <button type="button" className="btn small primary" disabled={busy} onClick={saveCategory}>ذخیره</button>
                    <button type="button" className="btn small" onClick={() => setEditing(null)}>انصراف</button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {visible.length === 0 && (
          <div className="ld-empty">
            <strong>{pubs.length === 0 ? 'هنوز موردی منتشر نشده است' : 'موردی با این فیلتر پیدا نشد'}</strong>
            <p>{pubs.length === 0 ? 'فایل یا پوشه‌ای را از «فایل‌های من» منتشر کنید تا اینجا نمایش داده شود.' : 'فیلتر یا جست‌وجو را تغییر دهید.'}</p>
          </div>
        )}
      </div>
    </section>
  );
}
