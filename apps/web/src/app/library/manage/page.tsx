'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, ApiError, setCsrfToken } from '@/lib/api';
import { AppShell, type Role } from '@/components/app-shell';
import '../dashboard/library-dashboard.css';

// Category manager for the super admin: browse the tree level by level, add a child, move a category, archive it.
// Only the super admin reaches the admin endpoints; the server enforces that again on every call.
type Me = { user: { id: string; role: Role; firstName: string; lastName: string; email: string }; csrfToken: string };
type Category = { id: string; parentId: string | null; name: string; sortOrder: number };
type View =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'forbidden' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; me: Me };

const ERROR_TEXT: Record<string, string> = {
  name_taken: 'نامی با همین عنوان در این سطح وجود دارد.',
  cycle: 'این دسته را نمی‌توان زیر زیرمجموعه‌ی خودش برد.',
  has_children: 'دسته‌ای که زیرمجموعه دارد بایگانی نمی‌شود.',
  in_use: 'این دسته انتشار فعال دارد و بایگانی نمی‌شود.',
  invalid_name: 'نام باید بین ۲ تا ۱۲۰ نویسه باشد.',
  category_not_found: 'دسته‌بندی پیدا نشد.',
};

export default function LibraryManagePage() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [trail, setTrail] = useState<Category[]>([]);
  const [children, setChildren] = useState<Category[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const open = useCallback(async (parent: Category | null) => {
    setChildren(await api<Category[]>(parent ? `/api/v1/library/categories?parent=${encodeURIComponent(parent.id)}` : '/api/v1/library/categories'));
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const me = await api<Me>('/api/v1/auth/me');
        setCsrfToken(me.csrfToken);
        if (me.user.role !== 'super_admin') { setView({ kind: 'forbidden' }); return; }
        await open(null);
        setView({ kind: 'ready', me });
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) { setView({ kind: 'signed-out' }); return; }
        setView({ kind: 'error', message: e instanceof ApiError ? e.code : 'بارگذاری دسته‌بندی‌ها انجام نشد.' });
      }
    })();
  }, [open]);

  const run = async (work: () => Promise<unknown>, ok: string) => {
    setBusy(true); setNotice(null);
    try {
      await work();
      await open(trail[trail.length - 1] ?? null);
      setNotice({ kind: 'success', text: ok });
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      setNotice({ kind: 'error', text: ERROR_TEXT[code] ?? 'عملیات انجام نشد.' });
    } finally {
      setBusy(false);
    }
  };

  const enter = async (c: Category) => {
    setTrail((t) => [...t, c]);
    await open(c);
  };

  const back = async (index: number) => {
    const next = trail.slice(0, index);
    setTrail(next);
    await open(next[next.length - 1] ?? null);
  };

  const add = (e: FormEvent) => {
    e.preventDefault();
    const parent = trail[trail.length - 1] ?? null;
    const value = name.trim();
    if (!value) return;
    void run(async () => {
      await api('/api/v1/admin/library/categories', { method: 'POST', body: JSON.stringify({ parentId: parent?.id ?? null, name: value }) });
      setName('');
    }, 'دسته ساخته شد');
  };

  const archive = (c: Category) => {
    if (!window.confirm(`«${c.name}» بایگانی شود؟`)) return;
    void run(() => api(`/api/v1/admin/library/categories/${c.id}`, { method: 'DELETE' }), 'دسته بایگانی شد');
  };

  if (view.kind === 'loading') {
    return <div className="app-standalone"><div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری…</div></div>;
  }
  if (view.kind === 'signed-out') {
    return <div className="app-standalone"><div className="empty-state"><strong>ابتدا وارد شوید</strong><div className="empty-state-action"><a className="btn primary" href="/login">ورود</a></div></div></div>;
  }
  if (view.kind === 'forbidden') {
    return <div className="app-standalone"><div className="empty-state"><strong>فقط مدیر ارشد</strong><p>مدیریت دسته‌بندی‌های انتشار فقط برای مدیر ارشد است.</p></div></div>;
  }
  if (view.kind === 'error') {
    return <div className="app-standalone"><div className="notice error">{view.message}</div></div>;
  }

  const { me } = view;
  return (
    <AppShell
      active="library"
      title="دسته‌بندی‌های انتشار عمومی"
      description="درخت دسته‌بندی برای کل سامانه؛ فقط مدیر ارشد آن را تعریف می‌کند."
      role={me.user.role}
      userName={`${me.user.firstName} ${me.user.lastName}`.trim()}
      userEmail={me.user.email}
      onSignOut={async () => { await api('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined); setCsrfToken(null); window.location.assign('/login'); }}
    >
      <nav className="ld-scope" aria-label="مسیر دسته‌بندی" style={{ flexWrap: 'wrap' }}>
        <button onClick={() => void back(0)}>همه</button>
        {trail.map((c, i) => (
          <button key={c.id} onClick={() => void back(i + 1)}>{c.name}</button>
        ))}
      </nav>

      {notice && <div className={notice.kind === 'error' ? 'notice error' : 'notice success'}>{notice.text}</div>}

      <div className="ld-card" style={{ padding: 16, marginBottom: 14 }}>
        <form onSubmit={add} className="ld-edit" style={{ padding: 0, borderTop: 0 }}>
          <input className="ld-input" value={name} onChange={(e) => setName(e.target.value)} placeholder={trail.length ? `زیرمجموعه‌ی «${trail[trail.length - 1]?.name}»` : 'مقطع جدید (مثلاً متوسطه)'} aria-label="نام دسته‌ی جدید" />
          <button className="btn primary" disabled={busy || name.trim().length < 2}>افزودن</button>
        </form>
      </div>

      <div className="ld-card">
        <ul className="ld-list">
          {children.map((c) => (
            <li key={c.id} className="ld-row">
              <div className="ld-body">
                <strong>{c.name}</strong>
                <small>برای دیدن زیرمجموعه باز کنید</small>
              </div>
              <div className="ld-actions">
                <button className="btn small" disabled={busy} onClick={() => void enter(c)}>باز کردن</button>
                <button className="btn small danger" disabled={busy} onClick={() => archive(c)}>بایگانی</button>
              </div>
            </li>
          ))}
        </ul>
        {children.length === 0 && <div className="ld-empty"><strong>اینجا دسته‌ای نیست</strong><p>با فرم بالا دسته‌ی جدید بسازید.</p></div>}
      </div>
    </AppShell>
  );
}
