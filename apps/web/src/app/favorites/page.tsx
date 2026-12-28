'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, setCsrfToken } from '@/lib/api';
import { AppShell, type Role } from '@/components/app-shell';
import './files-lists.css';

// Favorites and recent files in one page with two tabs. Both lists come from the same file shape.
// The sidebar can open the recent tab directly with ?tab=recent.
type Me = { user: { id: string; role: Role; firstName: string; lastName: string; email: string }; csrfToken: string };
type FileItem = {
  id: string;
  name: string;
  folderId?: string;
  sizeBytes: string;
  scanState: string;
  currentVersionId: string | null;
  updatedAt: number;
};
type Tab = 'favorites' | 'recent';
type View =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; me: Me };

const fa = (n: number) => new Intl.NumberFormat('fa-IR').format(n);
const when = (ms: number) => new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms));
const SCAN_TEXT: Record<string, string> = { clean: 'سالم', queued: 'در صف بررسی', scanning: 'در حال بررسی', rejected: 'ردشده', failed: 'ناموفق' };

function bytesText(raw: string | number): string {
  const n = Number(raw);
  if (!Number.isFinite(n)) return '—';
  if (n < 1024) return `${fa(n)} بایت`;
  const units = ['کیلوبایت', 'مگابایت', 'گیگابایت', 'ترابایت'];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 }).format(v)} ${units[i]}`;
}

export default function FilesListsPage() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [tab, setTab] = useState<Tab>('favorites');
  const [favorites, setFavorites] = useState<FileItem[]>([]);
  const [recent, setRecent] = useState<FileItem[]>([]);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('tab') === 'recent') setTab('recent');
  }, []);

  const loadLists = useCallback(async () => {
    const [fav, rec] = await Promise.all([
      api<FileItem[]>('/api/v1/favorites'),
      api<FileItem[]>('/api/v1/recent'),
    ]);
    setFavorites(fav);
    setRecent(rec);
  }, []);

  const load = useCallback(async () => {
    setView({ kind: 'loading' });
    try {
      const me = await api<Me>('/api/v1/auth/me');
      setCsrfToken(me.csrfToken);
      await loadLists();
      setView({ kind: 'ready', me });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setView({ kind: 'signed-out' }); return; }
      setView({ kind: 'error', message: e instanceof ApiError ? e.code : 'بارگذاری فهرست‌ها انجام نشد.' });
    }
  }, [loadLists]);

  useEffect(() => { void load(); }, [load]);

  const list = tab === 'favorites' ? favorites : recent;
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? list.filter((f) => f.name.toLowerCase().includes(q)) : list;
  }, [list, query]);

  const toggleFavorite = async (file: FileItem, enabled: boolean) => {
    setBusy(true); setNotice(null);
    try {
      await api(`/api/v1/files/${file.id}/favorite`, { method: 'PUT', body: JSON.stringify({ enabled }) });
      await loadLists();
      setNotice({ kind: 'success', text: enabled ? 'به علاقه‌مندی‌ها افزوده شد' : 'از علاقه‌مندی‌ها حذف شد' });
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof ApiError ? e.code : 'تغییر علاقه‌مندی انجام نشد.' });
    } finally {
      setBusy(false);
    }
  };

  const download = async (file: FileItem) => {
    if (!file.currentVersionId || file.scanState !== 'clean') return;
    setBusy(true); setNotice(null);
    try {
      const result = await api<{ url: string }>(`/api/v1/versions/${file.currentVersionId}/download-url`, { method: 'POST', body: '{}' });
      window.location.assign(result.url);
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof ApiError ? e.code : 'دریافت فایل انجام نشد.' });
    } finally {
      setBusy(false);
    }
  };

  if (view.kind === 'loading') {
    return <div className="app-standalone"><div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری…</div></div>;
  }
  if (view.kind === 'signed-out') {
    return <div className="app-standalone"><div className="empty-state"><strong>ابتدا وارد شوید</strong><p>برای دیدن فایل‌ها وارد حساب خود شوید.</p><div className="empty-state-action"><a className="btn primary" href="/login">ورود</a></div></div></div>;
  }
  if (view.kind === 'error') {
    return <div className="app-standalone"><div className="notice error">{view.message} <button className="btn small" onClick={() => void load()}>تلاش دوباره</button></div></div>;
  }

  const { me } = view;
  const isFav = tab === 'favorites';

  return (
    <AppShell
      active={isFav ? 'favorites' : 'recent'}
      title={isFav ? 'علاقه‌مندی‌ها' : 'فایل‌های اخیر'}
      description={isFav ? 'فایل‌هایی که برای دسترسی سریع نشان کرده‌اید.' : 'فایل‌هایی که اخیراً باز یا تغییر داده‌اید.'}
      role={me.user.role}
      userName={`${me.user.firstName} ${me.user.lastName}`.trim()}
      userEmail={me.user.email}
      onSignOut={async () => { await api('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined); setCsrfToken(null); window.location.assign('/login'); }}
    >
      <div className="fl-tabs" role="tablist" aria-label="نوع فهرست">
        <button role="tab" aria-selected={tab === 'favorites'} className={tab === 'favorites' ? 'chip active' : 'chip'} onClick={() => setTab('favorites')}>
          علاقه‌مندی‌ها <span className="chip-count">{fa(favorites.length)}</span>
        </button>
        <button role="tab" aria-selected={tab === 'recent'} className={tab === 'recent' ? 'chip active' : 'chip'} onClick={() => setTab('recent')}>
          اخیر <span className="chip-count">{fa(recent.length)}</span>
        </button>
      </div>

      {notice && <div className={notice.kind === 'error' ? 'notice error' : 'notice success'}>{notice.text}</div>}

      <div className="fl-card">
        <div className="fl-tools">
          <input
            className="fl-search"
            type="search"
            placeholder="جست‌وجو در نام فایل‌ها"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="جست‌وجو"
          />
        </div>

        <ul className="fl-list">
          {shown.map((file) => (
            <li key={file.id} className="fl-item">
              <span className="fl-icon" aria-hidden="true">{isFav ? '★' : '◷'}</span>
              <div className="fl-body">
                <strong>{file.name}</strong>
                <small>{bytesText(file.sizeBytes)} · {when(file.updatedAt)}</small>
              </div>
              <span className={`fl-scan scan-${file.scanState}`}>{SCAN_TEXT[file.scanState] ?? file.scanState}</span>
              <div className="fl-actions">
                <button className="btn small" disabled={busy || file.scanState !== 'clean' || !file.currentVersionId} onClick={() => void download(file)}>دریافت</button>
                <button className="btn small" disabled={busy} onClick={() => void toggleFavorite(file, !isFav)}>
                  {isFav ? 'حذف از علاقه‌مندی' : 'افزودن به علاقه‌مندی'}
                </button>
              </div>
            </li>
          ))}
        </ul>

        {shown.length === 0 && (
          <div className="fl-empty">
            <span className="fl-empty-icon" aria-hidden="true">{isFav ? '★' : '◷'}</span>
            <strong>{list.length === 0 ? (isFav ? 'هنوز فایلی را علاقه‌مند نکرده‌اید' : 'هنوز فایلی باز نشده است') : 'فایلی با این جست‌وجو پیدا نشد'}</strong>
            <p>{list.length === 0 ? (isFav ? 'با زدن علاقه‌مندی روی هر فایل، آن را اینجا می‌بینید.' : 'فایل‌هایی که باز یا ویرایش می‌کنید، اینجا نمایش داده می‌شوند.') : 'جست‌وجو را تغییر دهید.'}</p>
          </div>
        )}
      </div>
    </AppShell>
  );
}
