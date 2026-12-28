'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '@/lib/api';
import './library-publish.css';

// Publish a file or a folder to the public library. The user chooses the category path (level / branch / subject).
// The publication starts as "pending": the owner confirms it with their password on the library dashboard.
type Category = { id: string; parentId: string | null; name: string };
export type PublishTarget = { kind: 'file' | 'folder'; id: string; name: string };

const ERROR_TEXT: Record<string, string> = {
  not_clean: 'فایل هنوز بررسی امنیتی را نگذرانده است. پس از تأیید بررسی دوباره تلاش کنید.',
  already_published: 'این مورد قبلاً منتشر شده است.',
  forbidden: 'اجازه‌ی انتشار این مورد را ندارید.',
  category_not_found: 'دسته‌بندی انتخاب‌شده دیگر معتبر نیست.',
  target_not_found: 'فایل یا پوشه پیدا نشد.',
};

// Breadth-first walk of the category tree, bounded, producing "level / branch / subject" paths.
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

export function LibraryPublishDialog({ target, onClose, onPublished }: { target: PublishTarget; onClose: () => void; onPublished: () => void }) {
  const [options, setOptions] = useState<{ id: string; path: string }[]>([]);
  const [categoryId, setCategoryId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    categoryPaths()
      .then((list) => { setOptions(list); setCategoryId(list[0]?.id ?? ''); })
      .catch(() => setError('بارگذاری دسته‌بندی‌ها انجام نشد.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!categoryId) return;
    setBusy(true); setError('');
    try {
      await api('/api/v1/library/publications', { method: 'POST', body: JSON.stringify({ targetKind: target.kind, targetId: target.id, categoryId }) });
      onPublished();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? (ERROR_TEXT[err.code] ?? 'انتشار انجام نشد.') : 'انتشار انجام نشد.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lp-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="lp-dialog" role="dialog" aria-modal="true" aria-labelledby="lp-title" onSubmit={submit}>
        <header className="lp-head">
          <div>
            <h2 id="lp-title">انتشار در کتابخانه‌ی عمومی</h2>
            <p>{target.kind === 'folder' ? 'پوشه' : 'فایل'}: {target.name}</p>
          </div>
          <button type="button" className="lp-close" onClick={onClose} aria-label="بستن">✕</button>
        </header>

        <p className="lp-note">انتشار پس از تأیید امنیتی شما (با گذرواژه) در کتابخانه قابل دیدن می‌شود.</p>

        {error && <div className="notice error">{error}</div>}

        {loading ? (
          <div className="lp-loading">در حال بارگذاری دسته‌بندی‌ها…</div>
        ) : options.length === 0 ? (
          <div className="lp-empty">هنوز دسته‌بندی‌ای توسط مدیر ارشد تعریف نشده است.</div>
        ) : (
          <label className="lp-field">
            <span>دسته‌بندی مقصد</span>
            <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} required>
              {options.map((o) => <option key={o.id} value={o.id}>{o.path}</option>)}
            </select>
          </label>
        )}

        <footer className="lp-actions">
          <button type="button" className="btn" onClick={onClose}>انصراف</button>
          <button type="submit" className="btn primary" disabled={busy || loading || !categoryId}>{busy ? 'در حال ثبت…' : 'ثبت انتشار'}</button>
        </footer>
      </form>
    </div>
  );
}
