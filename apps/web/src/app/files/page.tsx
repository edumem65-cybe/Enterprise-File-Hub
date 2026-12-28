'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, setCsrfToken } from '@/lib/api';
import { AppShell, type Role } from '@/components/app-shell';
import { UploadZone } from '@/components/upload-manager';
import { ShareDialog, type ShareTarget } from '@/components/share-dialog';
import { LibraryPublishDialog, type PublishTarget } from '@/components/library-publish';
import './files-page.css';

// File browser in the new design: upload, new folder, rename, sharing, public library publishing,
// move-to-trash for files and folders, breadcrumbs, grid and list views, search and sort, download, favorites.
// Uses the same endpoints as the main screen.
type Me = { user: { id: string; role: Role; firstName: string; lastName: string; email: string }; csrfToken: string };
type Folder = { id: string; parentId: string | null; name: string };
type FileItem = {
  id: string;
  name: string;
  folderId: string;
  sizeBytes: string;
  scanState: string;
  versionCount: number;
  currentVersionId: string | null;
  updatedAt: number;
};
type Browse = { folder: Folder | null; breadcrumb: { id: string; name: string }[]; folders: Folder[]; files: FileItem[] };
type View =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; me: Me };

const fa = (n: number) => new Intl.NumberFormat('fa-IR').format(n);
const when = (ms: number) => new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium' }).format(new Date(ms));
const SCAN_TEXT: Record<string, string> = { clean: 'سالم', queued: 'در صف بررسی', scanning: 'در حال بررسی', rejected: 'ردشده', failed: 'ناموفق', quarantined: 'قرنطینه' };

function bytesText(raw: string | number): string {
  const n = Number(raw);
  if (!Number.isFinite(n)) return '—';
  if (n < 1024) return `${fa(n)} بایت`;
  const units = ['کیلوبایت', 'مگابایت', 'گیگابایت', 'ترابایت'];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 }).format(v)} ${units[i]}`;
}

export default function FilesPage() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [browse, setBrowse] = useState<Browse | null>(null);
  const [mode, setMode] = useState<'grid' | 'list'>('grid');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'date' | 'name' | 'size'>('date');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [shareTarget, setShareTarget] = useState<ShareTarget | null>(null);
  const [publishTarget, setPublishTarget] = useState<PublishTarget | null>(null);

  const open = useCallback(async (id: string | null) => {
    const path = id ? `/api/v1/folders/${encodeURIComponent(id)}` : '/api/v1/folders';
    setBrowse(await api<Browse>(path));
    setFolderId(id);
    setQuery('');
  }, []);

  const refresh = useCallback(async () => { await open(folderId); }, [open, folderId]);

  const load = useCallback(async () => {
    setView({ kind: 'loading' });
    try {
      const me = await api<Me>('/api/v1/auth/me');
      setCsrfToken(me.csrfToken);
      await open(null);
      setView({ kind: 'ready', me });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setView({ kind: 'signed-out' }); return; }
      setView({ kind: 'error', message: e instanceof ApiError ? e.code : 'بارگذاری فایل‌ها انجام نشد.' });
    }
  }, [open]);

  useEffect(() => { void load(); }, [load]);

  const act = async (work: () => Promise<unknown>, ok: string) => {
    setBusy(true); setNotice(null);
    try {
      await work();
      await refresh();
      setNotice({ kind: 'success', text: ok });
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof ApiError ? e.code : 'عملیات انجام نشد.' });
    } finally {
      setBusy(false);
    }
  };

  const q = query.trim().toLowerCase();
  const folders = useMemo(() => (browse?.folders ?? []).filter((f) => !q || f.name.toLowerCase().includes(q)), [browse, q]);
  const files = useMemo(() => {
    const list = (browse?.files ?? []).filter((f) => !q || f.name.toLowerCase().includes(q));
    return [...list].sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name, 'fa');
      if (sort === 'size') return Number(b.sizeBytes) - Number(a.sizeBytes);
      return b.updatedAt - a.updatedAt;
    });
  }, [browse, q, sort]);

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

  const newFolder = () => {
    const name = window.prompt('نام پوشه‌ی جدید:');
    if (!name?.trim()) return;
    void act(() => api('/api/v1/folders', { method: 'POST', body: JSON.stringify({ parentId: folderId, name: name.trim() }) }), 'پوشه ساخته شد');
  };

  const renameFolder = (f: Folder) => {
    const name = window.prompt('نام جدید پوشه:', f.name);
    if (!name?.trim() || name.trim() === f.name) return;
    void act(() => api(`/api/v1/folders/${f.id}`, { method: 'PATCH', body: JSON.stringify({ name: name.trim() }) }), 'نام پوشه تغییر کرد');
  };

  const deleteFolder = (f: Folder) => {
    if (!window.confirm(`پوشه‌ی «${f.name}» حذف شود؟ فقط پوشه‌ی خالی حذف می‌شود.`)) return;
    void act(() => api(`/api/v1/folders/${f.id}`, { method: 'DELETE' }), 'پوشه حذف شد');
  };

  const renameFile = (f: FileItem) => {
    const name = window.prompt('نام جدید فایل:', f.name);
    if (!name?.trim() || name.trim() === f.name) return;
    void act(() => api(`/api/v1/files/${f.id}`, { method: 'PATCH', body: JSON.stringify({ name: name.trim() }) }), 'نام فایل تغییر کرد');
  };

  const trashFile = (f: FileItem) => {
    if (!window.confirm(`«${f.name}» به سطل زباله منتقل شود؟`)) return;
    void act(() => api(`/api/v1/files/${f.id}`, { method: 'DELETE' }), 'فایل به سطل زباله رفت');
  };

  const favorite = async (file: FileItem) => {
    setBusy(true); setNotice(null);
    try {
      await api(`/api/v1/files/${file.id}/favorite`, { method: 'PUT', body: JSON.stringify({ enabled: true }) });
      setNotice({ kind: 'success', text: 'به علاقه‌مندی‌ها افزوده شد' });
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof ApiError ? e.code : 'افزودن به علاقه‌مندی انجام نشد.' });
    } finally {
      setBusy(false);
    }
  };

  if (view.kind === 'loading') {
    return <div className="app-standalone"><div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری فایل‌ها…</div></div>;
  }
  if (view.kind === 'signed-out') {
    return <div className="app-standalone"><div className="empty-state"><strong>ابتدا وارد شوید</strong><p>برای دیدن فایل‌های خود وارد حساب شوید.</p><div className="empty-state-action"><a className="btn primary" href="/login">ورود</a></div></div></div>;
  }
  if (view.kind === 'error') {
    return <div className="app-standalone"><div className="notice error">{view.message} <button className="btn small" onClick={() => void load()}>تلاش دوباره</button></div></div>;
  }

  const { me } = view;
  const currentName = browse?.folder?.name ?? 'فضای اصلی';
  const empty = folders.length === 0 && files.length === 0;

  return (
    <AppShell
      active="files"
      title={currentName}
      description="بارگذاری، پوشه‌ها و فایل‌های شما."
      role={me.user.role}
      userName={`${me.user.firstName} ${me.user.lastName}`.trim()}
      userEmail={me.user.email}
      onSignOut={async () => { await api('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined); setCsrfToken(null); window.location.assign('/login'); }}
      actions={<button className="btn small" disabled={busy} onClick={newFolder}>پوشه‌ی جدید</button>}
    >
      <UploadZone folderId={folderId} onUploaded={(destination) => { if (!folderId && destination) void open(null); else void refresh(); }} />

      <nav className="fp-crumbs" aria-label="مسیر پوشه">
        <button className="fp-crumb" onClick={() => void open(null)}>فضای اصلی</button>
        {(browse?.breadcrumb ?? []).map((c) => (
          <span key={c.id} className="fp-crumb-wrap">
            <span className="fp-sep" aria-hidden="true">/</span>
            <button className="fp-crumb" onClick={() => void open(c.id)}>{c.name}</button>
          </span>
        ))}
        {browse?.folder && <span className="fp-crumb-wrap"><span className="fp-sep" aria-hidden="true">/</span><span className="fp-crumb is-current">{browse.folder.name}</span></span>}
      </nav>

      {notice && <div className={notice.kind === 'error' ? 'notice error' : 'notice success'}>{notice.text}</div>}

      <div className="fp-card">
        <div className="fp-tools">
          <input className="fp-search" type="search" placeholder="جست‌وجو در این پوشه" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="جست‌وجو در پوشه" />
          <select className="fp-sort" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="مرتب‌سازی">
            <option value="date">جدیدترین</option>
            <option value="name">نام</option>
            <option value="size">حجم</option>
          </select>
          <div className="fp-view" role="group" aria-label="نوع نمایش">
            <button className={mode === 'grid' ? 'is-on' : ''} aria-pressed={mode === 'grid'} onClick={() => setMode('grid')}>شبکه‌ای</button>
            <button className={mode === 'list' ? 'is-on' : ''} aria-pressed={mode === 'list'} onClick={() => setMode('list')}>فهرستی</button>
          </div>
        </div>

        {mode === 'grid' && (
          <div className="fp-grid">
            {folders.map((f) => (
              <div key={f.id} className="fp-folder-wrap">
                <button className="fp-folder" onClick={() => void open(f.id)} disabled={busy}>
                  <span className="fp-folder-icon" aria-hidden="true">▰</span>
                  <strong>{f.name}</strong>
                  <small>پوشه</small>
                </button>
                <div className="fp-mini-actions">
                  <button className="btn small" disabled={busy} onClick={() => setShareTarget({ kind: 'folder', id: f.id, name: f.name })}>اشتراک</button>
                  <button className="btn small" disabled={busy} onClick={() => setPublishTarget({ kind: 'folder', id: f.id, name: f.name })}>انتشار عمومی</button>
                  <button className="btn small" disabled={busy} onClick={() => renameFolder(f)}>تغییر نام</button>
                  <button className="btn small danger" disabled={busy} onClick={() => deleteFolder(f)}>حذف</button>
                </div>
              </div>
            ))}
            {files.map((f) => (
              <article key={f.id} className="fp-file">
                <span className="fp-file-icon" aria-hidden="true">▤</span>
                <strong title={f.name}>{f.name}</strong>
                <small>{bytesText(f.sizeBytes)} · {fa(f.versionCount)} نسخه</small>
                <div className="fp-file-foot">
                  <span className={`fp-scan scan-${f.scanState}`}>{SCAN_TEXT[f.scanState] ?? f.scanState}</span>
                </div>
                <div className="fp-file-actions">
                  <button className="btn small" disabled={busy || f.scanState !== 'clean' || !f.currentVersionId} onClick={() => void download(f)}>دریافت</button>
                  <button className="btn small" disabled={busy} onClick={() => setShareTarget({ kind: 'file', id: f.id, name: f.name })}>اشتراک</button>
                  <button className="btn small" disabled={busy || f.scanState !== 'clean'} onClick={() => setPublishTarget({ kind: 'file', id: f.id, name: f.name })}>انتشار عمومی</button>
                  <button className="btn small" disabled={busy} onClick={() => void favorite(f)} aria-label={`افزودن ${f.name} به علاقه‌مندی‌ها`}>★</button>
                  <button className="btn small" disabled={busy} onClick={() => renameFile(f)}>نام</button>
                  <button className="btn small danger" disabled={busy} onClick={() => trashFile(f)}>حذف</button>
                </div>
              </article>
            ))}
          </div>
        )}

        {mode === 'list' && (
          <div className="fp-table-wrap">
            <table className="fp-table">
              <thead>
                <tr><th scope="col">نام</th><th scope="col">حجم</th><th scope="col">نسخه‌ها</th><th scope="col">آخرین تغییر</th><th scope="col">وضعیت</th><th scope="col"><span className="sr-only">عملیات</span></th></tr>
              </thead>
              <tbody>
                {folders.map((f) => (
                  <tr key={f.id}>
                    <td><button className="fp-row-name" onClick={() => void open(f.id)} disabled={busy}><span className="fp-folder-icon is-small" aria-hidden="true">▰</span>{f.name}</button></td>
                    <td>—</td><td>—</td><td>—</td><td>—</td>
                    <td className="fp-row-actions">
                      <button className="btn small" disabled={busy} onClick={() => setShareTarget({ kind: 'folder', id: f.id, name: f.name })}>اشتراک</button>
                      <button className="btn small" disabled={busy} onClick={() => setPublishTarget({ kind: 'folder', id: f.id, name: f.name })}>انتشار عمومی</button>
                      <button className="btn small" disabled={busy} onClick={() => renameFolder(f)}>تغییر نام</button>
                      <button className="btn small danger" disabled={busy} onClick={() => deleteFolder(f)}>حذف</button>
                    </td>
                  </tr>
                ))}
                {files.map((f) => (
                  <tr key={f.id}>
                    <td><span className="fp-row-name"><span className="fp-file-icon is-small" aria-hidden="true">▤</span>{f.name}</span></td>
                    <td>{bytesText(f.sizeBytes)}</td>
                    <td>{fa(f.versionCount)}</td>
                    <td>{when(f.updatedAt)}</td>
                    <td><span className={`fp-scan scan-${f.scanState}`}>{SCAN_TEXT[f.scanState] ?? f.scanState}</span></td>
                    <td className="fp-row-actions">
                      <button className="btn small" disabled={busy || f.scanState !== 'clean' || !f.currentVersionId} onClick={() => void download(f)}>دریافت</button>
                      <button className="btn small" disabled={busy} onClick={() => setShareTarget({ kind: 'file', id: f.id, name: f.name })}>اشتراک</button>
                      <button className="btn small" disabled={busy || f.scanState !== 'clean'} onClick={() => setPublishTarget({ kind: 'file', id: f.id, name: f.name })}>انتشار عمومی</button>
                      <button className="btn small" disabled={busy} onClick={() => void favorite(f)}>★</button>
                      <button className="btn small" disabled={busy} onClick={() => renameFile(f)}>نام</button>
                      <button className="btn small danger" disabled={busy} onClick={() => trashFile(f)}>حذف</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {empty && (
          <div className="fp-empty">
            <span className="fp-empty-icon" aria-hidden="true">▰</span>
            <strong>{query ? 'موردی با این جست‌وجو پیدا نشد' : 'این پوشه خالی است'}</strong>
            <p>{query ? 'جست‌وجو را تغییر دهید.' : 'فایل‌ها را بارگذاری کنید یا یک پوشه بسازید.'}</p>
          </div>
        )}
      </div>

      {shareTarget && <ShareDialog target={shareTarget} onClose={() => setShareTarget(null)} />}
      {publishTarget && (
        <LibraryPublishDialog
          target={publishTarget}
          onClose={() => setPublishTarget(null)}
          onPublished={() => setNotice({ kind: 'success', text: 'انتشار ثبت شد. برای فعال شدن، در داشبورد انتشار عمومی تأیید امنیتی را با گذرواژه انجام دهید.' })}
        />
      )}
    </AppShell>
  );
}
