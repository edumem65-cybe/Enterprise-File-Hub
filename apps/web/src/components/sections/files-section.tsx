'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, json, uploadTus, type UploadProgress } from '@/lib/api';
import { UploadZone } from '@/components/upload-manager';
import { ShareDialog, type ShareTarget } from '@/components/share-dialog';
import { LibraryPublishDialog, type PublishTarget } from '@/components/library-publish';
import { FolderTree } from '@/components/folder-tree';
import { VersionsDialog } from '@/components/sections/versions-dialog';
import '@/app/files/files-page.css';
import '@/components/tree.css';

// "My files" section of the unified dashboard: folder tree, upload, folders, rename, copy, move (drag and drop),
// sharing, public publishing, versions, preview, download (single and ZIP), move to trash, search, sort, grid and
// list views, and favorites. Renders only the section body; the dashboard shell provides the frame.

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

const fa = (n: number) => new Intl.NumberFormat('fa-IR').format(n);
const when = (ms: number) => new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium' }).format(new Date(ms));
const SCAN_TEXT: Record<string, string> = { clean: 'سالم', queued: 'در صف بررسی', scanning: 'در حال بررسی', rejected: 'ردشده', failed: 'ناموفق', quarantined: 'قرنطینه' };
const canPreview = (name: string) => /\.(pdf|png|jpe?g|gif|webp|txt|docx|xlsx|pptx|odt|ods|odp)$/i.test(name);

function bytesText(raw: string | number): string {
  const n = Number(raw);
  if (!Number.isFinite(n)) return '—';
  if (n < 1024) return `${fa(n)} بایت`;
  const units = ['کیلوبایت', 'مگابایت', 'گیگابایت', 'ترابایت'];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 }).format(v)} ${units[i]}`;
}

export function FilesSection() {
  const [browse, setBrowse] = useState<Browse | null>(null);
  const [mode, setMode] = useState<'grid' | 'list'>('grid');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'date' | 'name' | 'size'>('date');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [shareTarget, setShareTarget] = useState<ShareTarget | null>(null);
  const [publishTarget, setPublishTarget] = useState<PublishTarget | null>(null);
  const [versionsOf, setVersionsOf] = useState<FileItem | null>(null);
  const [uploads, setUploads] = useState<UploadProgress[]>([]);

  const open = useCallback(async (id: string | null) => {
    const path = id ? `/api/v1/folders/${encodeURIComponent(id)}` : '/api/v1/folders';
    setBrowse(await api<Browse>(path));
    setFolderId(id);
    setQuery('');
    setSelectedIds([]);
  }, []);

  useEffect(() => {
    open(null).catch((e) => setError(e instanceof ApiError ? e.code : 'بارگذاری فایل‌ها انجام نشد.'));
  }, [open]);

  const refresh = useCallback(async () => { await open(folderId); }, [open, folderId]);

  const act = async (work: () => Promise<unknown>, ok: string) => {
    setBusy(true); setNotice(null);
    try {
      await work();
      await refresh();
      if (ok) setNotice({ kind: 'success', text: ok });
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof ApiError ? e.code : 'عملیات انجام نشد.' });
    } finally {
      setBusy(false);
    }
  };

  const trackUpload = useCallback((p: UploadProgress) => setUploads((old) => {
    const next = [...old]; const index = next.findIndex((x) => x.name === p.name);
    if (index >= 0) next[index] = p; else next.push(p);
    return next.slice(-8);
  }), []);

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

  const preview = async (file: FileItem) => {
    if (!file.currentVersionId) return;
    const popup = window.open('about:blank', '_blank');
    if (!popup) { setNotice({ kind: 'error', text: 'باز شدن پنجره‌ی جدید را در مرورگر مجاز کنید.' }); return; }
    popup.opener = null;
    try {
      const r = await api<{ url: string }>(`/api/v1/versions/${file.currentVersionId}/preview-url`, { method: 'POST', body: '{}' });
      popup.location.assign(r.url);
    } catch (e) {
      popup.close();
      setNotice({ kind: 'error', text: e instanceof ApiError ? e.code : 'پیش‌نمایش انجام نشد.' });
    }
  };

  const copyFile = (f: FileItem) => void act(
    () => api(`/api/v1/files/${f.id}/copy`, { method: 'POST', body: json({ targetFolderId: folderId }) }),
    'یک کپی مستقل از فایل ساخته شد',
  );

  const copyFolder = (f: Folder) => void act(
    () => api(`/api/v1/folders/${f.id}/copy`, { method: 'POST', body: json({ targetFolderId: folderId }) }),
    'کپی پوشه و محتویات آن ساخته شد',
  );

  const newFolder = () => {
    const name = window.prompt('نام پوشه‌ی جدید:');
    if (!name?.trim()) return;
    void act(() => api('/api/v1/folders', { method: 'POST', body: json({ parentId: folderId, name: name.trim() }) }), 'پوشه ساخته شد');
  };

  const renameFolder = (f: Folder) => {
    const name = window.prompt('نام جدید پوشه:', f.name);
    if (!name?.trim() || name.trim() === f.name) return;
    void act(() => api(`/api/v1/folders/${f.id}`, { method: 'PATCH', body: json({ name: name.trim() }) }), 'نام پوشه تغییر کرد');
  };

  const deleteFolder = (f: Folder) => {
    if (!window.confirm(`پوشه‌ی «${f.name}» حذف شود؟ فقط پوشه‌ی خالی حذف می‌شود.`)) return;
    void act(() => api(`/api/v1/folders/${f.id}`, { method: 'DELETE' }), 'پوشه حذف شد');
  };

  const renameFile = (f: FileItem) => {
    const name = window.prompt('نام جدید فایل:', f.name);
    if (!name?.trim() || name.trim() === f.name) return;
    void act(() => api(`/api/v1/files/${f.id}`, { method: 'PATCH', body: json({ name: name.trim() }) }), 'نام فایل تغییر کرد');
  };

  const trashFile = (f: FileItem) => {
    if (!window.confirm(`«${f.name}» به سطل زباله منتقل شود؟`)) return;
    void act(() => api(`/api/v1/files/${f.id}`, { method: 'DELETE' }), 'فایل به سطل زباله رفت');
  };

  const favorite = async (file: FileItem) => {
    setBusy(true); setNotice(null);
    try {
      await api(`/api/v1/files/${file.id}/favorite`, { method: 'PUT', body: json({ enabled: true }) });
      setNotice({ kind: 'success', text: 'به علاقه‌مندی‌ها افزوده شد' });
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof ApiError ? e.code : 'افزودن به علاقه‌مندی انجام نشد.' });
    } finally {
      setBusy(false);
    }
  };

  const toggleSelected = (id: string) => setSelectedIds((ids) => ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);

  const bulkTrash = () => {
    if (!selectedIds.length || !window.confirm(`${fa(selectedIds.length)} فایل به سطل زباله منتقل شوند؟`)) return;
    void act(async () => {
      for (const id of selectedIds) await api(`/api/v1/files/${id}`, { method: 'DELETE' });
    }, 'فایل‌های انتخاب‌شده به سطل زباله رفتند');
  };

  const bulkDownload = () => {
    if (!selectedIds.length) return;
    if (selectedIds.length > 50) { setNotice({ kind: 'error', text: 'حداکثر ۵۰ فایل را می‌توانید هم‌زمان دریافت کنید.' }); return; }
    window.location.assign(`/files-zip?ids=${encodeURIComponent(selectedIds.join(','))}`);
  };

  const moveFile = (fileId: string, target: string) => void act(
    () => api(`/api/v1/files/${fileId}`, { method: 'PATCH', body: json({ folderId: target }) }),
    'فایل به پوشه‌ی مقصد منتقل شد',
  );

  const moveFolder = (movingId: string, parentId: string | null) => void act(
    () => api(`/api/v1/folders/${movingId}`, { method: 'PATCH', body: json({ parentId }) }),
    'پوشه به مقصد منتقل شد',
  );

  if (error) return <div className="notice error">{error}</div>;
  if (!browse) return <div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری فایل‌ها…</div>;

  const empty = folders.length === 0 && files.length === 0;

  return (
    <section className="fs-section" aria-label="فایل‌های من">
      <div className="fs-toolbar">
        <button className="btn small" disabled={busy} onClick={newFolder}>پوشه‌ی جدید</button>
      </div>

      <UploadZone folderId={folderId} onUploaded={(destination) => { if (!folderId && destination) void open(null); else void refresh(); }} />

      {uploads.length > 0 && (
        <div className="panel" style={{ marginBottom: 12 }}>
          <div className="panel-head"><h3>وضعیت آپلودها</h3><button className="btn small" onClick={() => setUploads([])}>پاک کردن فهرست</button></div>
        </div>
      )}

      <div className="files-layout">
        <FolderTree
          selected={folderId}
          onSelect={(id) => void open(id).catch((e) => setNotice({ kind: 'error', text: e instanceof ApiError ? e.code : 'باز کردن پوشه انجام نشد.' }))}
          onChanged={() => void refresh()}
          onProgress={trackUpload}
          onError={(e) => setNotice({ kind: 'error', text: e instanceof ApiError ? e.code : 'عملیات انجام نشد.' })}
          onMoveFile={moveFile}
          onMoveFolder={moveFolder}
        />

        <div className="fs-main">
          <nav className="fp-crumbs" aria-label="مسیر پوشه">
            <button className="fp-crumb" onClick={() => void open(null)}>فضای اصلی</button>
            {(browse.breadcrumb ?? []).map((c) => (
              <span key={c.id} className="fp-crumb-wrap">
                <span className="fp-sep" aria-hidden="true">/</span>
                <button className="fp-crumb" onClick={() => void open(c.id)}>{c.name}</button>
              </span>
            ))}
            {browse.folder && <span className="fp-crumb-wrap"><span className="fp-sep" aria-hidden="true">/</span><span className="fp-crumb is-current">{browse.folder.name}</span></span>}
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

            {selectedIds.length > 0 && (
              <div className="file-selection-bar">
                <span>{fa(selectedIds.length)} فایل انتخاب شده</span>
                <button className="btn small" onClick={bulkDownload}>دریافت ZIP</button>
                <button className="btn small danger" disabled={busy} onClick={bulkTrash}>انتقال به سطل زباله</button>
                <button className="btn small" onClick={() => setSelectedIds([])}>لغو انتخاب</button>
              </div>
            )}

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
                      <button className="btn small" disabled={busy} onClick={() => copyFolder(f)}>کپی پوشه</button>
                      <button className="btn small" disabled={busy} onClick={() => renameFolder(f)}>تغییر نام</button>
                      <button className="btn small danger" disabled={busy} onClick={() => deleteFolder(f)}>حذف</button>
                    </div>
                  </div>
                ))}
                {files.map((f) => (
                  <article key={f.id} className="fp-file" draggable onDragStart={(e) => { e.dataTransfer.setData('application/x-filehub-file', f.id); e.dataTransfer.effectAllowed = 'move'; }}>
                    <label className="file-card-select"><input type="checkbox" checked={selectedIds.includes(f.id)} onChange={() => toggleSelected(f.id)} aria-label={`انتخاب ${f.name}`} /></label>
                    <span className="fp-file-icon" aria-hidden="true">▤</span>
                    <strong title={f.name}>{f.name}</strong>
                    <small>{bytesText(f.sizeBytes)} · {fa(f.versionCount)} نسخه</small>
                    <div className="fp-file-foot">
                      <span className={`fp-scan scan-${f.scanState}`}>{SCAN_TEXT[f.scanState] ?? f.scanState}</span>
                    </div>
                    <div className="fp-file-actions">
                      <button className="btn small" disabled={busy || f.scanState !== 'clean' || !f.currentVersionId} onClick={() => void download(f)}>دریافت</button>
                      {canPreview(f.name) && <button className="btn small" disabled={busy || f.scanState !== 'clean' || !f.currentVersionId} onClick={() => void preview(f)}>پیش‌نمایش</button>}
                      <button className="btn small" disabled={busy} onClick={() => setVersionsOf(f)}>نسخه‌ها</button>
                      <button className="btn small" disabled={busy} onClick={() => copyFile(f)}>کپی</button>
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
                    <tr><th scope="col"><span className="sr-only">انتخاب</span></th><th scope="col">نام</th><th scope="col">حجم</th><th scope="col">نسخه‌ها</th><th scope="col">آخرین تغییر</th><th scope="col">وضعیت</th><th scope="col"><span className="sr-only">عملیات</span></th></tr>
                  </thead>
                  <tbody>
                    {folders.map((f) => (
                      <tr key={f.id}>
                        <td></td>
                        <td><button className="fp-row-name" onClick={() => void open(f.id)} disabled={busy}><span className="fp-folder-icon is-small" aria-hidden="true">▰</span>{f.name}</button></td>
                        <td>—</td><td>—</td><td>—</td><td>—</td>
                        <td className="fp-row-actions">
                          <button className="btn small" disabled={busy} onClick={() => setShareTarget({ kind: 'folder', id: f.id, name: f.name })}>اشتراک</button>
                          <button className="btn small" disabled={busy} onClick={() => setPublishTarget({ kind: 'folder', id: f.id, name: f.name })}>انتشار عمومی</button>
                          <button className="btn small" disabled={busy} onClick={() => copyFolder(f)}>کپی پوشه</button>
                          <button className="btn small" disabled={busy} onClick={() => renameFolder(f)}>تغییر نام</button>
                          <button className="btn small danger" disabled={busy} onClick={() => deleteFolder(f)}>حذف</button>
                        </td>
                      </tr>
                    ))}
                    {files.map((f) => (
                      <tr key={f.id} draggable onDragStart={(e) => { e.dataTransfer.setData('application/x-filehub-file', f.id); e.dataTransfer.effectAllowed = 'move'; }}>
                        <td><input type="checkbox" checked={selectedIds.includes(f.id)} onChange={() => toggleSelected(f.id)} aria-label={`انتخاب ${f.name}`} /></td>
                        <td><span className="fp-row-name"><span className="fp-file-icon is-small" aria-hidden="true">▤</span>{f.name}</span></td>
                        <td>{bytesText(f.sizeBytes)}</td>
                        <td>{fa(f.versionCount)}</td>
                        <td>{when(f.updatedAt)}</td>
                        <td><span className={`fp-scan scan-${f.scanState}`}>{SCAN_TEXT[f.scanState] ?? f.scanState}</span></td>
                        <td className="fp-row-actions">
                          <button className="btn small" disabled={busy || f.scanState !== 'clean' || !f.currentVersionId} onClick={() => void download(f)}>دریافت</button>
                          {canPreview(f.name) && <button className="btn small" disabled={busy || f.scanState !== 'clean' || !f.currentVersionId} onClick={() => void preview(f)}>پیش‌نمایش</button>}
                          <button className="btn small" disabled={busy} onClick={() => setVersionsOf(f)}>نسخه‌ها</button>
                          <button className="btn small" disabled={busy} onClick={() => copyFile(f)}>کپی</button>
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
                <strong>{q ? 'موردی با این جست‌وجو پیدا نشد' : 'این پوشه خالی است'}</strong>
                <p>{q ? 'جست‌وجو را تغییر دهید.' : 'فایل‌ها را بارگذاری کنید یا یک پوشه بسازید.'}</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {shareTarget && <ShareDialog target={shareTarget} onClose={() => setShareTarget(null)} />}
      {publishTarget && (
        <LibraryPublishDialog
          target={publishTarget}
          onClose={() => setPublishTarget(null)}
          onPublished={() => setNotice({ kind: 'success', text: 'انتشار ثبت شد. تأیید امنیتی را در بخش انتشار عمومی انجام دهید.' })}
        />
      )}
      {versionsOf && <VersionsDialog file={versionsOf} onClose={() => setVersionsOf(null)} onChanged={() => void refresh()} />}
    </section>
  );
}
