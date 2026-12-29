'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '@/lib/api';
import '@/app/library/dashboard/library-dashboard.css';

// "Publication categories" section for the super admin: define the tree used by the public library
// (level, branch, subject, and deeper), browse it, add a child, archive a category that has no children and no
// active publication. Only the super admin reaches these endpoints; the server enforces that on every call.

type Category = { id: string; parentId: string | null; name: string; sortOrder: number };

const ERROR_TEXT: Record<string, string> = {
  name_taken: 'نامی با همین عنوان در این سطح وجود دارد.',
  has_children: 'دسته‌ای که زیرمجموعه دارد بایگانی نمی‌شود.',
  in_use: 'این دسته انتشار فعال دارد و بایگانی نمی‌شود.',
  invalid_name: 'نام باید بین ۲ تا ۱۲۰ نویسه باشد.',
};

export function CategoriesSection() {
  const [trail, setTrail] = useState<Category[]>([]);
  const [children, setChildren] = useState<Category[]>([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const open = useCallback(async (parent: Category | null) => {
    setChildren(await api<Category[]>(parent ? `/api/v1/library/categories?parent=${encodeURIComponent(parent.id)}` : '/api/v1/library/categories'));
  }, []);

  useEffect(() => {
    open(null).catch((e) => setError(e instanceof ApiError ? e.code : 'بارگذاری دسته‌بندی‌ها انجام نشد.'));
  }, [open]);

  const current = trail[trail.length - 1] ?? null;

  const enter = async (c: Category) => {
    setTrail((t) => [...t, c]);
    await open(c);
  };

  const back = async (index: number) => {
    const next = trail.slice(0, index);
    setTrail(next);
    await open(next[next.length - 1] ?? null);
  };

  const run = async (work: () => Promise<void>, ok: string) => {
    setBusy(true); setError(''); setNotice('');
    try {
      await work();
      await open(current);
      setNotice(ok);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : '';
      setError(ERROR_TEXT[code] ?? 'عملیات انجام نشد.');
    } finally {
      setBusy(false);
    }
  };

  const add = (e: FormEvent) => {
    e.preventDefault();
    const value = name.trim();
    if (value.length < 2) return;
    void run(async () => {
      await api('/api/v1/admin/library/categories', { method: 'POST', body: JSON.stringify({ parentId: current?.id ?? null, name: value }) });
      setName('');
    }, 'دسته ساخته شد');
  };

  const archive = (c: Category) => {
    if (!window.confirm(`«${c.name}» بایگانی شود؟`)) return;
    void run(() => api(`/api/v1/admin/library/categories/${c.id}`, { method: 'DELETE' }).then(() => undefined), 'دسته بایگانی شد');
  };

  return (
    <section className="ld-section" aria-label="دسته‌بندی انتشار">
      <p className="muted" style={{ marginTop: 0 }}>
        این درخت برای کل سامانه است؛ هر سطح می‌تواند زیرمجموعه داشته باشد. کاربران هنگام انتشار، یکی از این دسته‌ها را انتخاب می‌کنند.
        {' '}<a href="/library" target="_blank" rel="noreferrer">نمایش عمومی کتابخانه</a>
      </p>

      <nav className="ld-scope" aria-label="مسیر دسته‌بندی" style={{ flexWrap: 'wrap' }}>
        <button onClick={() => void back(0)}>همه</button>
        {trail.map((c, i) => <button key={c.id} onClick={() => void back(i + 1)}>{c.name}</button>)}
      </nav>

      {error && <div className="notice error">{error}</div>}
      {notice && <div className="notice success">{notice}</div>}

      <div className="ld-card" style={{ padding: 16, marginBottom: 14 }}>
        <form onSubmit={add} className="ld-edit" style={{ padding: 0, borderTop: 0 }}>
          <input className="ld-input" value={name} onChange={(e) => setName(e.target.value)} placeholder={current ? `زیرمجموعه‌ی «${current.name}»` : 'مقطع جدید (مثلاً متوسطه)'} aria-label="نام دسته‌ی جدید" />
          <button className="btn primary" disabled={busy || name.trim().length < 2}>افزودن</button>
        </form>
      </div>

      <div className="ld-card">
        <ul className="ld-list">
          {children.map((c) => (
            <li key={c.id} className="ld-row">
              <div className="ld-body"><strong>{c.name}</strong><small>برای دیدن زیرمجموعه باز کنید</small></div>
              <div className="ld-actions">
                <button className="btn small" disabled={busy} onClick={() => void enter(c)}>باز کردن</button>
                <button className="btn small danger" disabled={busy} onClick={() => archive(c)}>بایگانی</button>
              </div>
            </li>
          ))}
        </ul>
        {children.length === 0 && <div className="ld-empty"><strong>اینجا دسته‌ای نیست</strong><p>با فرم بالا دسته‌ی جدید بسازید.</p></div>}
      </div>
    </section>
  );
}
