'use client';

import { useCallback, useEffect, useState } from 'react';
import './library-page.css';

// Public library at its own address. No sign-in: visitors walk down the category tree
// (level -> branch -> subject) and download approved, clean files. Uses only the public API endpoints.
type Category = { id: string; parentId: string | null; name: string; sortOrder: number };
type Publication = { id: string; categoryId: string; targetKind: 'file' | 'folder'; name: string; publishedAt: number };

const dateText = (ms: number) => new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium' }).format(new Date(ms));

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path, { credentials: 'omit' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

export default function LibraryView({ initialCategories = null }: { initialCategories?: Category[] | null }) {
  const [trail, setTrail] = useState<Category[]>([]);
  const [children, setChildren] = useState<Category[]>(initialCategories ?? []);
  const [files, setFiles] = useState<Publication[]>([]);
  const [loading, setLoading] = useState(initialCategories === null);
  const [error, setError] = useState('');

  const open = useCallback(async (parent: Category | null) => {
    setLoading(true); setError('');
    try {
      const current = parent?.id ?? null;
      const kids = await getJson<Category[]>(current ? `/api/v1/library/categories?parent=${encodeURIComponent(current)}` : '/api/v1/library/categories');
      setChildren(kids);
      setFiles(current ? await getJson<Publication[]>(`/api/v1/library/categories/${encodeURIComponent(current)}/contents`) : []);
    } catch {
      setError('بارگذاری کتابخانه انجام نشد. دوباره تلاش کنید.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (initialCategories === null) void open(null); }, [open, initialCategories]);

  const enter = (c: Category) => {
    setTrail((t) => [...t, c]);
    void open(c);
  };

  const back = (index: number) => {
    const next = trail.slice(0, index);
    setTrail(next);
    void open(next[next.length - 1] ?? null);
  };

  return (
    <main className="lib-page">
      <header className="lib-head">
        <h1>کتابخانه‌ی عمومی</h1>
        <p>دسته‌بندی را انتخاب کنید و فایل‌های منتشرشده را دانلود کنید.</p>
      </header>

      <nav className="lib-trail" aria-label="مسیر دسته‌بندی">
        <button onClick={() => back(0)}>همه</button>
        {trail.map((c, i) => (
          <span key={c.id} className="lib-trail-item">
            <span aria-hidden="true">›</span>
            <button onClick={() => back(i + 1)} aria-current={i === trail.length - 1 ? 'page' : undefined}>{c.name}</button>
          </span>
        ))}
      </nav>

      {error && <div className="lib-error" role="alert">{error}</div>}
      {loading && <div className="lib-loading">در حال بارگذاری…</div>}

      {!loading && children.length > 0 && (
        <section className="lib-grid" aria-label="دسته‌ها">
          {children.map((c) => (
            <button key={c.id} className="lib-card" onClick={() => enter(c)}>
              <span className="lib-card-icon" aria-hidden="true">▤</span>
              <strong>{c.name}</strong>
              <small>باز کردن</small>
            </button>
          ))}
        </section>
      )}

      {!loading && trail.length > 0 && (
        <section className="lib-files" aria-label="فایل‌های منتشرشده">
          <h2>فایل‌ها</h2>
          <ul>
            {files.map((f) => (
              <li key={f.id} className="lib-file">
                <div className="lib-file-body">
                  <strong>{f.name || (f.targetKind === 'folder' ? 'پوشه' : 'فایل')}</strong>
                  <small>منتشر شده در {dateText(f.publishedAt)}</small>
                </div>
                {f.targetKind === 'file' ? (
                  <a className="lib-download" href={`/api/v1/library/publications/${encodeURIComponent(f.id)}/download`}>دانلود</a>
                ) : (
                  <span className="lib-soon">به‌زودی</span>
                )}
              </li>
            ))}
          </ul>
          {files.length === 0 && <p className="lib-empty">در این دسته هنوز فایلی منتشر نشده است.</p>}
        </section>
      )}

      {!loading && children.length === 0 && trail.length === 0 && !error && (
        <p className="lib-empty">هنوز دسته‌ای در کتابخانه تعریف نشده است.</p>
      )}
    </main>
  );
}
