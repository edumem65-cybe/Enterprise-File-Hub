'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, setCsrfToken } from '@/lib/api';
import { AppShell, type Role } from '@/components/app-shell';
import './library-dashboard.css';

// Public publications dashboard. Each role sees what the server's visibility rules allow; the page only renders
// what the API returns and shows the actions the server accepts. Statistics use the same scope.
type Me = { user: { id: string; role: Role; firstName: string; lastName: string; email: string }; csrfToken: string };
type Pub = {
  id: string;
  categoryId: string;
  targetKind: 'file' | 'folder';
  targetId: string;
  publisherId: string;
  status: 'pending' | 'approved' | 'rejected';
  publishedAt: number;
  confirmedAt: number | null;
  unpublishedAt: number | null;
};
type Category = { id: string; parentId: string | null; name: string; sortOrder: number };
type Stat = { publicationId: string; views: number; downloads: number };
type View =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; me: Me };

const fa = (n: number) => new Intl.NumberFormat('fa-IR').format(n);
const dateText = (ms: number | null) => (ms ? new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms)) : '—');
const STATUS_TEXT: Record<string, string> = { pending: 'در انتظار تأیید امنیتی', approved: 'تأییدشده', rejected: 'ردشده' };

// Flattens the category tree (breadth-first, bounded) into "level / branch / subject" paths for the category picker.
async function allCategories(): Promise<{ id: string; path: string }[]> {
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

export default function LibraryDashboardPage() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [pubs, setPubs] = useState<Pub[]>([]);
  const [stats, setStats] = useState<Stat[]>([]);
  const [cats, setCats] = useState<{ id: string; path: string }[]>([]);
  const [scope, setScope] = useState<'mine' | 'all'>('all');
  const [editing, setEditing] = useState<{ pubId: string; categoryId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [catName, setCatName] = useState<Record<string, string>>({});

  const load = useCallback(async (nextScope: 'mine' | 'all') => {
    const list = await api<Pub[]>(`/api/v1/library/publications?scope=${nextScope}`);
    setPubs(list);
    const now = Date.now();
    setStats(await api<Stat[]>(`/api/v1/library/stats?from=${encodeURIComponent(new Date(now - 30 * 86_400_000).toISOString())}&to=${encodeURIComponent(new Date(now).toISOString())}`));
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const me = await api<Me>('/api/v1/auth/me');
        setCsrfToken(me.csrfToken);
        const tree = await allCategories();
        setCats(tree);
        setCatName(Object.fromEntries(tree.map((c) => [c.id, c.path])));
        await load('all');
        setView({ kind: 'ready', me });
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) { setView({ kind: 'signed-out' }); return; }
        setView({ kind: 'error', message: e instanceof ApiError ? e.code : 'بارگذاری داشبورد انجام نشد.' });
      }
    })();
  }, [load]);

  const statOf = useMemo(() => new Map(stats.map((s) => [s.publicationId, s])), [stats]);
  const visible = useMemo(() => (view.kind === 'ready' && scope === 'mine' ? pubs.filter((p) => p.publisherId === view.me.user.id) : pubs), [pubs, scope, view]);

  const run = async (work: () => Promise<unknown>, ok: string) => {
    setBusy(true); setNotice(null);
    try {
      await work();
      await load(scope === 'mine' ? 'mine' : 'all');
      setNotice({ kind: 'success', text: ok });
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof ApiError ? e.code : 'عملیات انجام نشد.' });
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

  if (view.kind === 'loading') {
    return <div className="app-standalone"><div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری داشبورد انتشار…</div></div>;
  }
  if (view.kind === 'signed-out') {
    return <div className="app-standalone"><div className="empty-state"><strong>ابتدا وارد شوید</strong><p>برای دیدن انتشارهای خود وارد حساب شوید.</p><div className="empty-state-action"><a className="btn primary" href="/login">ورود</a></div></div></div>;
  }
  if (view.kind === 'error') {
    return <div className="app-standalone"><div className="notice error">{view.message}</div></div>;
  }

  const { me } = view;
  const totalViews = visible.reduce((sum, p) => sum + (statOf.get(p.id)?.views ?? 0), 0);
  const totalDownloads = visible.reduce((sum, p) => sum + (statOf.get(p.id)?.downloads ?? 0), 0);
  const pending = visible.filter((p) => p.status === 'pending' && p.publisherId === me.user.id).length;

  return (
    <AppShell
      active="library"
      title="انتشار عمومی"
      description="فایل‌های منتشرشده‌ی شما و آمار بازدید و دانلود آن‌ها."
      role={me.user.role}
      userName={`${me.user.firstName} ${me.user.lastName}`.trim()}
      userEmail={me.user.email}
      onSignOut={async () => { await api('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined); setCsrfToken(null); window.location.assign('/login'); }}
    >
      <div className="ld-summary">
        <div className="ld-stat"><span>انتشارها</span><strong>{fa(visible.length)}</strong></div>
        <div className="ld-stat"><span>بازدید (۳۰ روز)</span><strong>{fa(totalViews)}</strong></div>
        <div className="ld-stat"><span>دانلود (۳۰ روز)</span><strong>{fa(totalDownloads)}</strong></div>
        <div className="ld-stat is-wait"><span>در انتظار تأیید</span><strong>{fa(pending)}</strong></div>
      </div>

      {notice && <div className={notice.kind === 'error' ? 'notice error' : 'notice success'}>{notice.text}</div>}

      {me.user.role !== 'user' && (
        <div className="ld-scope" role="group" aria-label="دامنه‌ی نمایش">
          <button className={scope === 'all' ? 'is-on' : ''} aria-pressed={scope === 'all'} onClick={() => { setScope('all'); void load('all'); }}>همه‌ی موارد قابل‌دید</button>
          <button className={scope === 'mine' ? 'is-on' : ''} aria-pressed={scope === 'mine'} onClick={() => { setScope('mine'); void load('mine'); }}>انتشارهای من</button>
        </div>
      )}

      <div className="ld-card">
        <ul className="ld-list">
          {visible.map((p) => {
            const s = statOf.get(p.id);
            const canConfirm = p.status === 'pending';
            return (
              <li key={p.id} className="ld-row">
                <div className="ld-body">
                  <strong>{p.targetKind === 'folder' ? 'پوشه' : 'فایل'} <span className="ld-id">{p.targetId.slice(0, 8)}</span></strong>
                  <small>دسته‌بندی: {catName[p.categoryId] ?? 'نامشخص'}</small>
                  <small>منتشر شده: {dateText(p.publishedAt)}{p.confirmedAt ? ` · تأیید: ${dateText(p.confirmedAt)}` : ''}</small>
                  <small>بازدید {fa(s?.views ?? 0)} · دانلود {fa(s?.downloads ?? 0)}</small>
                </div>
                <span className={`ld-pill tone-${p.status}`}>{STATUS_TEXT[p.status] ?? p.status}</span>
                <div className="ld-actions">
                  {canConfirm && <button className="btn small primary" disabled={busy} onClick={() => confirm(p)}>تأیید امنیتی</button>}
                  <button className="btn small" disabled={busy} onClick={() => setEditing({ pubId: p.id, categoryId: p.categoryId })}>ویرایش دسته‌بندی</button>
                  <button className="btn small danger" disabled={busy} onClick={() => withdraw(p)}>حذف از انتشار</button>
                </div>
                {editing?.pubId === p.id && (
                  <div className="ld-edit">
                    <select className="ld-input" value={editing.categoryId} onChange={(e) => setEditing({ pubId: p.id, categoryId: e.target.value })} aria-label="دسته‌بندی جدید">
                      {cats.map((c) => <option key={c.id} value={c.id}>{c.path}</option>)}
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
            <p>فایل یا پوشه‌ای را از فضای کاری منتشر کنید تا اینجا نمایش داده شود.</p>
          </div>
        )}
      </div>
    </AppShell>
  );
}
