'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { api, ApiError } from '@/lib/api';
import '@/app/library/dashboard/library-dashboard.css';

// "Public library" section of the unified dashboard.
// Everyone sees the publications their role may see (server-side visibility). Every role can confirm and manage
// what it sees. The super admin also sees a "categories" view to define the publication tree.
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

const fa = (n: number) => new Intl.NumberFormat('fa-IR').format(n);
const dateText = (ms: number | null) => (ms ? new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms)) : '—');
const STATUS_TEXT: Record<string, string> = { pending: 'در انتظار تأیید امنیتی', approved: 'تأییدشده', rejected: 'ردشده' };
const CAT_ERROR: Record<string, string> = {
  name_taken: 'نامی با همین عنوان در این سطح وجود دارد.',
  has_children: 'دسته‌ای که زیرمجموعه دارد بایگانی نمی‌شود.',
  in_use: 'این دسته انتشار فعال دارد و بایگانی نمی‌شود.',
  invalid_name: 'نام باید بین ۲ تا ۱۲۰ نویسه باشد.',
};

// Flattens the category tree (breadth-first, bounded) into "level / branch / subject" paths.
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
  const [view, setView] = useState<'publications' | 'categories'>('publications');
  const [pubs, setPubs] = useState<Pub[]>([]);
  const [stats, setStats] = useState<Stat[]>([]);
  const [paths, setPaths] = useState<{ id: string; path: string }[]>([]);
  const [scope, setScope] = useState<'mine' | 'all'>('all');
  const [editing, setEditing] = useState<{ pubId: string; categoryId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  // Categories view (super admin): browse the tree, add, archive.
  const [trail, setTrail] = useState<Category[]>([]);
  const [children, setChildren] = useState<Category[]>([]);
  const [catName, setCatName] = useState('');

  const load = useCallback(async (nextScope: 'mine' | 'all') => {
    setPubs(await api<Pub[]>(`/api/v1/library/publications?scope=${nextScope}`));
    const now = Date.now();
    setStats(await api<Stat[]>(`/api/v1/library/stats?from=${encodeURIComponent(new Date(now - 30 * 86_400_000).toISOString())}&to=${encodeURIComponent(new Date(now).toISOString())}`));
  }, []);

  useEffect(() => {
    (async () => {
      try {
        await load(role === 'user' ? 'mine' : 'all');
        setPaths(await categoryPaths());
      } catch (e) {
        setError(e instanceof ApiError ? e.code : 'بارگذاری انتشارها انجام نشد.');
      }
    })();
  }, [load, role]);

  const openCategory = useCallback(async (parent: Category | null) => {
    setChildren(await api<Category[]>(parent ? `/api/v1/library/categories?parent=${encodeURIComponent(parent.id)}` : '/api/v1/library/categories'));
  }, []);

  useEffect(() => {
    if (view === 'categories' && role === 'super_admin') void openCategory(trail[trail.length - 1] ?? null);
  }, [view, role, trail, openCategory]);

  const statOf = useMemo(() => new Map(stats.map((s) => [s.publicationId, s])), [stats]);
  const pathOf = useMemo(() => new Map(paths.map((p) => [p.id, p.path])), [paths]);
  const visible = useMemo(() => (scope === 'mine' ? pubs.filter((p) => p.publisherId === userId) : pubs), [pubs, scope, userId]);

  const run = async (work: () => Promise<unknown>, ok: string) => {
    setBusy(true); setNotice(null);
    try {
      await work();
      await load(scope === 'mine' ? 'mine' : 'all');
      setNotice({ kind: 'success', text: ok });
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      setNotice({ kind: 'error', text: CAT_ERROR[code] ?? (code || 'عملیات انجام نشد.') });
    } finally {
      setBusy(false);
    }
  };

  const confirm = (p: Pub) => {
    const pass = window.prompt('برای تأیید امنیتی، گذرواژه‌ی خود را دوباره وارد کنید:');
    if (!pass) return;
    void run(() => api(`/api/v1/library/publications/${p.id}/confirm`, { method: 'POST', body: JSON.stringify({ password: pass }) }), 'انتشار تأیید شد');
  };

  const withdraw = (p: Pub) => {
    if (!window.confirm('این مورد از انتشار عمومی برداشته شود؟')) return;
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

  const addCategory = (e: FormEvent) => {
    e.preventDefault();
    const value = catName.trim();
    if (value.length < 2) return;
    const parent = trail[trail.length - 1] ?? null;
    void (async () => {
      setBusy(true); setNotice(null);
      try {
        await api('/api/v1/admin/library/categories', { method: 'POST', body: JSON.stringify({ parentId: parent?.id ?? null, name: value }) });
        setCatName('');
        await openCategory(parent);
        setPaths(await categoryPaths());
        setNotice({ kind: 'success', text: 'دسته ساخته شد' });
      } catch (err) {
        const code = err instanceof ApiError ? err.code : '';
        setNotice({ kind: 'error', text: CAT_ERROR[code] ?? 'ساخت دسته انجام نشد.' });
      } finally {
        setBusy(false);
      }
    })();
  };

  const archiveCategory = (c: Category) => {
    if (!window.confirm(`«${c.name}» بایگانی شود؟`)) return;
    void (async () => {
      setBusy(true); setNotice(null);
      try {
        await api(`/api/v1/admin/library/categories/${c.id}`, { method: 'DELETE' });
        await openCategory(trail[trail.length - 1] ?? null);
        setPaths(await categoryPaths());
        setNotice({ kind: 'success', text: 'دسته بایگانی شد' });
      } catch (err) {
        const code = err instanceof ApiError ? err.code : '';
        setNotice({ kind: 'error', text: CAT_ERROR[code] ?? 'بایگانی انجام نشد.' });
      } finally {
        setBusy(false);
      }
    })();
  };

  if (error) return <div className="notice error">{error}</div>;

  const totalViews = visible.reduce((sum, p) => sum + (statOf.get(p.id)?.views ?? 0), 0);
  const totalDownloads = visible.reduce((sum, p) => sum + (statOf.get(p.id)?.downloads ?? 0), 0);
  const pending = visible.filter((p) => p.status === 'pending' && p.publisherId === userId).length;

  return (
    <section className="ld-section" aria-label="انتشار عمومی">
      {role === 'super_admin' && (
        <div className="ld-scope" role="group" aria-label="بخش انتشار">
          <button className={view === 'publications' ? 'is-on' : ''} aria-pressed={view === 'publications'} onClick={() => setView('publications')}>انتشارها</button>
          <button className={view === 'categories' ? 'is-on' : ''} aria-pressed={view === 'categories'} onClick={() => setView('categories')}>دسته‌بندی انتشار</button>
        </div>
      )}

      {notice && <div className={notice.kind === 'error' ? 'notice error' : 'notice success'}>{notice.text}</div>}

      {view === 'publications' && (
        <>
          <div className="ld-summary">
            <div className="ld-stat"><span>انتشارها</span><strong>{fa(visible.length)}</strong></div>
            <div className="ld-stat"><span>بازدید (۳۰ روز)</span><strong>{fa(totalViews)}</strong></div>
            <div className="ld-stat"><span>دانلود (۳۰ روز)</span><strong>{fa(totalDownloads)}</strong></div>
            <div className="ld-stat is-wait"><span>در انتظار تأیید</span><strong>{fa(pending)}</strong></div>
          </div>

          {role !== 'user' && (
            <div className="ld-scope" role="group" aria-label="دامنه‌ی نمایش">
              <button className={scope === 'all' ? 'is-on' : ''} aria-pressed={scope === 'all'} onClick={() => { setScope('all'); void load('all'); }}>همه‌ی موارد قابل‌دید</button>
              <button className={scope === 'mine' ? 'is-on' : ''} aria-pressed={scope === 'mine'} onClick={() => { setScope('mine'); void load('mine'); }}>انتشارهای من</button>
            </div>
          )}

          <div className="ld-card">
            <ul className="ld-list">
              {visible.map((p) => {
                const s = statOf.get(p.id);
                return (
                  <li key={p.id} className="ld-row">
                    <div className="ld-body">
                      <strong>{p.name || (p.targetKind === 'folder' ? 'پوشه' : 'فایل')}</strong>
                      <small>دسته‌بندی: {pathOf.get(p.categoryId) ?? 'نامشخص'}</small>
                      <small>منتشر شده: {dateText(p.publishedAt)}{p.confirmedAt ? ` · تأیید: ${dateText(p.confirmedAt)}` : ''}</small>
                      <small>بازدید {fa(s?.views ?? 0)} · دانلود {fa(s?.downloads ?? 0)}</small>
                    </div>
                    <span className={`ld-pill tone-${p.status}`}>{STATUS_TEXT[p.status] ?? p.status}</span>
                    <div className="ld-actions">
                      {p.status === 'pending' && <button className="btn small primary" disabled={busy} onClick={() => confirm(p)}>تأیید امنیتی</button>}
                      <button className="btn small" disabled={busy} onClick={() => setEditing({ pubId: p.id, categoryId: p.categoryId })}>ویرایش دسته‌بندی</button>
                      <button className="btn small danger" disabled={busy} onClick={() => withdraw(p)}>حذف از انتشار</button>
                    </div>
                    {editing?.pubId === p.id && (
                      <div className="ld-edit">
                        <select className="ld-input" value={editing.categoryId} onChange={(e) => setEditing({ pubId: p.id, categoryId: e.target.value })} aria-label="دسته‌بندی جدید">
                          {paths.map((c) => <option key={c.id} value={c.id}>{c.path}</option>)}
                        </select>
                        <button className="btn small primary" disabled={busy} onClick={saveCategory}>ذخیره</button>
                        <button className="btn small" onClick={() => setEditing(null)}>انصراف</button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {visible.length === 0 && (
              <div className="ld-empty">
                <strong>هنوز موردی منتشر نشده است</strong>
                <p>فایل یا پوشه‌ای را از «فایل‌های من» منتشر کنید تا اینجا نمایش داده شود.</p>
              </div>
            )}
          </div>
        </>
      )}

      {view === 'categories' && role === 'super_admin' && (
        <>
          <nav className="ld-scope" aria-label="مسیر دسته‌بندی" style={{ flexWrap: 'wrap' }}>
            <button onClick={() => setTrail([])}>همه</button>
            {trail.map((c, i) => <button key={c.id} onClick={() => setTrail(trail.slice(0, i + 1))}>{c.name}</button>)}
          </nav>
          <div className="ld-card" style={{ padding: 16, marginBottom: 14 }}>
            <form onSubmit={addCategory} className="ld-edit" style={{ padding: 0, borderTop: 0 }}>
              <input className="ld-input" value={catName} onChange={(e) => setCatName(e.target.value)} placeholder={trail.length ? `زیرمجموعه‌ی «${trail[trail.length - 1]?.name}»` : 'مقطع جدید (مثلاً متوسطه)'} aria-label="نام دسته‌ی جدید" />
              <button className="btn primary" disabled={busy || catName.trim().length < 2}>افزودن</button>
            </form>
          </div>
          <div className="ld-card">
            <ul className="ld-list">
              {children.map((c) => (
                <li key={c.id} className="ld-row">
                  <div className="ld-body"><strong>{c.name}</strong><small>برای دیدن زیرمجموعه باز کنید</small></div>
                  <div className="ld-actions">
                    <button className="btn small" disabled={busy} onClick={() => setTrail((t) => [...t, c])}>باز کردن</button>
                    <button className="btn small danger" disabled={busy} onClick={() => archiveCategory(c)}>بایگانی</button>
                  </div>
                </li>
              ))}
            </ul>
            {children.length === 0 && <div className="ld-empty"><strong>اینجا دسته‌ای نیست</strong><p>با فرم بالا دسته‌ی جدید بسازید.</p></div>}
          </div>
        </>
      )}
    </section>
  );
}
