'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, json, type UploadProgress } from '@/lib/api';
import { UploadZone } from '@/components/upload-manager';
import { ShareDialog, type ShareTarget } from '@/components/share-dialog';
import { LibraryPublishDialog, type PublishTarget } from '@/components/library-publish';
import { FolderTree } from '@/components/folder-tree';
import { VersionsDialog } from '@/components/sections/versions-dialog';
import { ActionMenu, type MenuItem } from '@/components/action-menu';
import { NameDialog } from '@/components/name-dialog';
import { Icon } from '@/components/icons';
import '@/app/files/files-page.css';
import '@/app/files-pages.css';
import '@/components/tree.css';

// "My files" section. One toolbar, one primary action per item, everything else in the item's menu.
// Names are entered in the design's own dialog. Behaviour otherwise unchanged: upload, folders, rename, copy,
// move (drag and drop), sharing, publishing, versions, preview, download (single and ZIP), trash, favourites.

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
type NameTask =
  | { kind: 'new-folder' }
  | { kind: 'rename-folder'; folder: Folder }
  | { kind: 'rename-file'; file: FileItem };

const fa = (n: number) => new Intl.NumberFormat('fa-IR').format(n);
const dateText = (ms: number) => new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium' }).format(new Date(ms));
const SCAN: Record<string, { text: string; tone: 'ok' | 'wait' | 'bad' }> = {
  clean: { text: 'سالم', tone: 'ok' },
  queued: { text: 'در صف بررسی', tone: 'wait' },
  scanning: { text: 'در حال بررسی', tone: 'wait' },
  rejected: { text: 'ردشده', tone: 'bad' },
  failed: { text: 'ناموفق', tone: 'bad' },
  quarantined: { text: 'قرنطینه', tone: 'bad' },
};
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

function StatusPill({ scanState }: { scanState: string }) {
  const s = SCAN[scanState] ?? { text: scanState, tone: 'wait' as const };
  return <span className={`ui-pill tone-${s.tone}`}>{s.text}</span>;
}

export function FilesSection() {
  const [browse, setBrowse] = useState<Browse | null>(null);
  const [mode, setMode] = useState<'grid' | 'list'>('grid');
  const [query, setQuery] = useState('');
  const [globalSearch, setGlobalSearch] = useState(false);
  const [globalResults, setGlobalResults] = useState<FileItem[]>([]);
  const [globalLoading, setGlobalLoading] = useState(false);
  const [globalError, setGlobalError] = useState('');
  const [sort, setSort] = useState<'date' | 'oldest' | 'name' | 'size'>('date');
  const [typeFilter, setTypeFilter] = useState('all');
  const [scanFilter, setScanFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('all');
  const [sizeFilter, setSizeFilter] = useState('all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [shareTarget, setShareTarget] = useState<ShareTarget | null>(null);
  const [publishTarget, setPublishTarget] = useState<PublishTarget | null>(null);
  const [versionsOf, setVersionsOf] = useState<FileItem | null>(null);
  const [nameTask, setNameTask] = useState<NameTask | null>(null);
  const [, setUploads] = useState<UploadProgress[]>([]);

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

  const q = query.trim().toLowerCase();
  useEffect(() => {
    if (!globalSearch || q.length < 2) { setGlobalResults([]); setGlobalError(''); setGlobalLoading(false); return; }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setGlobalLoading(true); setGlobalError('');
      api<FileItem[]>(`/api/v1/files/search?q=${encodeURIComponent(q)}`)
        .then((rows) => { if (!cancelled) setGlobalResults(rows); })
        .catch((e) => { if (!cancelled) { setGlobalResults([]); setGlobalError(e instanceof ApiError ? e.code : 'جست‌وجوی سراسری انجام نشد.'); } })
        .finally(() => { if (!cancelled) setGlobalLoading(false); });
    }, 280);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [globalSearch, q]);
  const folders = useMemo(() => globalSearch ? [] : (browse?.folders ?? []).filter((f) => !q || f.name.toLowerCase().includes(q)), [browse, q, globalSearch]);
  const files = useMemo(() => {
    const list = (globalSearch ? globalResults : (browse?.files ?? [])).filter((f) => {
      if (q && !f.name.toLowerCase().includes(q)) return false;
      if (scanFilter !== 'all' && f.scanState !== scanFilter) return false;
      const age = Date.now() - f.updatedAt;
      if (dateFilter === 'today' && age > 86400000) return false;
      if (dateFilter === 'week' && age > 7 * 86400000) return false;
      if (dateFilter === 'month' && age > 30 * 86400000) return false;
      const size = Number(f.sizeBytes);
      if (sizeFilter === 'small' && size >= 10 * 1024 * 1024) return false;
      if (sizeFilter === 'medium' && (size < 10 * 1024 * 1024 || size >= 100 * 1024 * 1024)) return false;
      if (sizeFilter === 'large' && size < 100 * 1024 * 1024) return false;
      const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
      const kind = /^(png|jpe?g|gif|webp|svg|bmp)$/.test(ext) ? 'image' : /^(pdf|docx?|odt|txt|rtf)$/.test(ext) ? 'document' : /^(xlsx?|csv|ods)$/.test(ext) ? 'sheet' : /^(pptx?|odp)$/.test(ext) ? 'presentation' : 'other';
      return typeFilter === 'all' || kind === typeFilter;
    });
    return [...list].sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name, 'fa');
      if (sort === 'size') return Number(b.sizeBytes) - Number(a.sizeBytes);
      if (sort === 'oldest') return a.updatedAt - b.updatedAt;
      return b.updatedAt - a.updatedAt;
    });
  }, [browse, q, sort, typeFilter, scanFilter, dateFilter, sizeFilter, globalSearch, globalResults]);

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

  const copyFile = (f: FileItem) => void act(() => api(`/api/v1/files/${f.id}/copy`, { method: 'POST', body: json({ targetFolderId: folderId }) }), 'یک کپی مستقل از فایل ساخته شد');
  const copyFolder = (f: Folder) => void act(() => api(`/api/v1/folders/${f.id}/copy`, { method: 'POST', body: json({ targetFolderId: folderId }) }), 'کپی پوشه و محتویات آن ساخته شد');

  const submitName = (value: string) => {
    const task = nameTask;
    setNameTask(null);
    if (!task) return;
    if (task.kind === 'new-folder') {
      void act(() => api('/api/v1/folders', { method: 'POST', body: json({ parentId: folderId, name: value }) }), 'پوشه ساخته شد');
    } else if (task.kind === 'rename-folder') {
      if (value === task.folder.name) return;
      void act(() => api(`/api/v1/folders/${task.folder.id}`, { method: 'PATCH', body: json({ name: value }) }), 'نام پوشه تغییر کرد');
    } else {
      if (value === task.file.name) return;
      void act(() => api(`/api/v1/files/${task.file.id}`, { method: 'PATCH', body: json({ name: value }) }), 'نام فایل تغییر کرد');
    }
  };

  const deleteFolder = (f: Folder) => {
    if (!window.confirm(`پوشه‌ی «${f.name}» حذف شود؟ فقط پوشه‌ی خالی حذف می‌شود.`)) return;
    void act(() => api(`/api/v1/folders/${f.id}`, { method: 'DELETE' }), 'پوشه حذف شد');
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

  const toggleSelected = (id: string) => setSelectedIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  const bulkTrash = () => {
    if (!selectedIds.length || !window.confirm(`${fa(selectedIds.length)} فایل به سطل زباله منتقل شوند؟`)) return;
    void act(async () => { for (const id of selectedIds) await api(`/api/v1/files/${id}`, { method: 'DELETE' }); }, 'فایل‌های انتخاب‌شده به سطل زباله رفتند');
  };

  const bulkDownload = () => {
    if (!selectedIds.length) return;
    if (selectedIds.length > 50) { setNotice({ kind: 'error', text: 'حداکثر ۵۰ فایل را می‌توانید هم‌زمان دریافت کنید.' }); return; }
    window.location.assign(`/files-zip?ids=${encodeURIComponent(selectedIds.join(','))}`);
  };

  const moveFile = (fileId: string, target: string) => void act(() => api(`/api/v1/files/${fileId}`, { method: 'PATCH', body: json({ folderId: target }) }), 'فایل به پوشه‌ی مقصد منتقل شد');
  const moveFolder = (movingId: string, parentId: string | null) => void act(() => api(`/api/v1/folders/${movingId}`, { method: 'PATCH', body: json({ parentId }) }), 'پوشه به مقصد منتقل شد');

  const fileMenu = (f: FileItem): MenuItem[] => [
    { label: 'پیش‌نمایش', onSelect: () => void preview(f), disabled: !canPreview(f.name) || f.scanState !== 'clean' || !f.currentVersionId },
    { label: 'نسخه‌ها', onSelect: () => setVersionsOf(f) },
    { label: 'اشتراک‌گذاری', onSelect: () => setShareTarget({ kind: 'file', id: f.id, name: f.name }) },
    { label: 'انتشار عمومی', onSelect: () => setPublishTarget({ kind: 'file', id: f.id, name: f.name }), disabled: f.scanState !== 'clean' },
    { label: 'افزودن به علاقه‌مندی‌ها', onSelect: () => void favorite(f) },
    { label: 'کپی', onSelect: () => copyFile(f) },
    { label: 'تغییر نام', onSelect: () => setNameTask({ kind: 'rename-file', file: f }) },
    { label: 'انتقال به سطل زباله', onSelect: () => trashFile(f), danger: true },
  ];

  const folderMenu = (f: Folder): MenuItem[] => [
    { label: 'اشتراک‌گذاری', icon: <Icon name="share" size={16} />, onSelect: () => setShareTarget({ kind: 'folder', id: f.id, name: f.name }) },
    { label: 'انتشار عمومی', icon: <Icon name="publish" size={16} />, onSelect: () => setPublishTarget({ kind: 'folder', id: f.id, name: f.name }) },
    { label: 'کپی پوشه', icon: <Icon name="copy" size={16} />, onSelect: () => copyFolder(f) },
    { label: 'تغییر نام', icon: <Icon name="edit" size={16} />, onSelect: () => setNameTask({ kind: 'rename-folder', folder: f }) },
    { label: 'حذف پوشه', icon: <Icon name="trash" size={16} />, onSelect: () => deleteFolder(f), danger: true },
  ];

  if (error) return <div className="notice error">{error}</div>;
  if (!browse) return <div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری فایل‌ها…</div>;

  const empty = folders.length === 0 && files.length === 0;
  const activeFilters = [typeFilter !== 'all', scanFilter !== 'all', dateFilter !== 'all', sizeFilter !== 'all'].filter(Boolean).length;
  const clearFilters = () => { setQuery(''); setTypeFilter('all'); setScanFilter('all'); setDateFilter('all'); setSizeFilter('all'); setSort('date'); setGlobalResults([]); setGlobalError(''); };

  return (
    <section className="fs-section" aria-label="فایل‌های من">
      <UploadZone folderId={folderId} onUploaded={(destination) => { if (!folderId && destination) void open(null); else void refresh(); }} />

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

      <div className="ui-toolbar" role="toolbar" aria-label="ابزار فهرست">
        <label className="ui-search">
          <Icon name="search" size={17} />
          <input type="search" placeholder={globalSearch ? 'جست‌وجو در همه فایل‌های شما و زیرمجموعه…' : 'نام فایل، پسوند یا بخشی از نام را بنویسید…'} value={query} onChange={(e) => setQuery(e.target.value)} aria-label="جست‌وجو در نام فایل و پوشه" />
          {query && <button type="button" className="ui-search-clear" aria-label="پاک کردن جست‌وجو" onClick={() => setQuery('')}>×</button>}
        </label>
        <button type="button" className={`ui-global-search ${globalSearch ? 'is-active' : ''}`} aria-pressed={globalSearch} onClick={() => { setGlobalSearch((v) => !v); setGlobalResults([]); setGlobalError(''); }}><Icon name="search" size={15} /> {globalSearch ? 'جست‌وجوی همه فایل‌های شما' : 'فقط این پوشه'}</button>
        <label className="ui-select">
          <span className="sr-only">مرتب‌سازی</span>
          <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
            <option value="date">جدیدترین</option>
            <option value="oldest">قدیمی‌ترین</option>
            <option value="name">نام</option>
            <option value="size">بیشترین حجم</option>
          </select>
        </label>
        <label className="ui-select">
          <span className="sr-only">نوع فایل</span>
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} aria-label="فیلتر نوع فایل">
            <option value="all">همه نوع فایل</option><option value="document">اسناد</option><option value="image">تصاویر</option><option value="sheet">صفحه‌گسترده</option><option value="presentation">ارائه‌ها</option><option value="other">سایر فایل‌ها</option>
          </select>
        </label>
        <label className="ui-select">
          <span className="sr-only">بازه زمانی</span>
          <select value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} aria-label="فیلتر بازه زمانی">
            <option value="all">هر زمان</option><option value="today">۲۴ ساعت اخیر</option><option value="week">۷ روز اخیر</option><option value="month">۳۰ روز اخیر</option>
          </select>
        </label>
        <label className="ui-select">
          <span className="sr-only">حجم فایل</span>
          <select value={sizeFilter} onChange={(e) => setSizeFilter(e.target.value)} aria-label="فیلتر حجم فایل">
            <option value="all">هر حجمی</option><option value="small">کمتر از ۱۰ مگابایت</option><option value="medium">۱۰ تا ۱۰۰ مگابایت</option><option value="large">بیشتر از ۱۰۰ مگابایت</option>
          </select>
        </label>
        <label className="ui-select">
          <span className="sr-only">وضعیت بررسی امنیتی</span>
          <select value={scanFilter} onChange={(e) => setScanFilter(e.target.value)} aria-label="فیلتر وضعیت بررسی">
            <option value="all">همه وضعیت‌ها</option><option value="clean">سالم</option><option value="queued">در صف بررسی</option><option value="scanning">در حال بررسی</option><option value="rejected">ردشده</option><option value="quarantined">قرنطینه</option><option value="failed">ناموفق</option>
          </select>
        </label>
        <div className="ui-segment" role="group" aria-label="نوع نمایش">
          <button type="button" className={mode === 'grid' ? 'is-on' : ''} aria-pressed={mode === 'grid'} onClick={() => setMode('grid')} aria-label="نمای شبکه‌ای">
            <Icon name="grid" size={17} />
          </button>
          <button type="button" className={mode === 'list' ? 'is-on' : ''} aria-pressed={mode === 'list'} onClick={() => setMode('list')} aria-label="نمای فهرستی">
            <Icon name="list" size={17} />
          </button>
        </div>
        <button className="btn primary ui-toolbar-action" disabled={busy} onClick={() => setNameTask({ kind: 'new-folder' })}>
          <Icon name="plus" size={16} /> پوشه‌ی جدید
        </button>
      </div>

      <div className="ui-results-bar" aria-live="polite">
        <span>{globalSearch ? (q.length < 2 ? 'برای جست‌وجوی سراسری حداقل ۲ نویسه وارد کنید' : globalLoading ? 'در حال جست‌وجو در فایل‌های شما و زیرمجموعه…' : `${fa(files.length)} نتیجه از همه پوشه‌های مجاز`) : `${fa(folders.length + files.length)} مورد در این نما`}</span>
        {(query || activeFilters > 0) && <button type="button" onClick={clearFilters}>× پاک‌کردن جست‌وجو و فیلترها</button>}
      </div>

      {selectedIds.length > 0 && (
        <div className="ui-bulk" role="status">
          <span><strong>{fa(selectedIds.length)}</strong> مورد انتخاب شده</span>
          <div className="ui-bulk-actions">
            <button className="btn small" onClick={bulkDownload}><Icon name="download" size={15} /> دریافت ZIP</button>
            <button className="btn small danger" disabled={busy} onClick={bulkTrash}><Icon name="trash" size={15} /> سطل زباله</button>
            <button className="btn small ghost" onClick={() => setSelectedIds([])}>لغو انتخاب</button>
          </div>
        </div>
      )}

      {globalError && <div className="notice error">{globalError}</div>}
      {notice && <div className={notice.kind === 'error' ? 'notice error' : 'notice success'}>{notice.text}</div>}

      <div className="files-layout">
        <aside className="files-tree" aria-label="درخت پوشه‌ها">
          <FolderTree
            selected={folderId}
            onSelect={(id) => void open(id).catch((e) => setNotice({ kind: 'error', text: e instanceof ApiError ? e.code : 'باز کردن پوشه انجام نشد.' }))}
            onChanged={() => void refresh()}
            onProgress={(p) => setUploads((old) => [...old.filter((x) => x.name !== p.name), p].slice(-8))}
            onError={(e) => setNotice({ kind: 'error', text: e instanceof ApiError ? e.code : 'عملیات انجام نشد.' })}
            onMoveFile={moveFile}
            onMoveFolder={moveFolder}
          />
        </aside>

        <div className="files-main">
          {mode === 'grid' && (
            <div className="ui-grid">
              {folders.map((f) => (
                <article key={f.id} className="ui-card is-folder">
                  <button className="ui-card-open" onClick={() => void open(f.id)} disabled={busy}>
                    <span className="ui-card-icon is-folder"><Icon name="folder" size={22} /></span>
                    <strong>{f.name}</strong>
                    <small>پوشه</small>
                  </button>
                  <div className="ui-card-foot">
                    <span />
                    <ActionMenu items={folderMenu(f)} label={`عملیات پوشه ${f.name}`} />
                  </div>
                </article>
              ))}
              {files.map((f) => (
                <article key={f.id} className={selectedIds.includes(f.id) ? 'ui-card is-selected' : 'ui-card'} draggable onDragStart={(e) => { e.dataTransfer.setData('application/x-filehub-file', f.id); e.dataTransfer.effectAllowed = 'move'; }}>
                  <label className="ui-check"><input type="checkbox" checked={selectedIds.includes(f.id)} onChange={() => toggleSelected(f.id)} aria-label={`انتخاب ${f.name}`} /></label>
                  <div className="ui-card-head">
                    <span className="ui-card-icon"><Icon name="files" size={22} /></span>
                    <StatusPill scanState={f.scanState} />
                  </div>
                  <strong className="ui-card-title" title={f.name}>{f.name}</strong>
                  <small>{bytesText(f.sizeBytes)} · {fa(f.versionCount)} نسخه</small>
                  <div className="ui-card-foot">
                    {globalSearch && <button className="btn small" disabled={busy} onClick={() => { setGlobalSearch(false); void open(f.folderId); }}><Icon name="folder" size={15} /> محل فایل</button>}
                    <button className="btn small" disabled={busy || f.scanState !== 'clean' || !f.currentVersionId} onClick={() => void download(f)}>
                      <Icon name="download" size={15} /> دریافت
                    </button>
                    <ActionMenu items={fileMenu(f)} label={`عملیات ${f.name}`} />
                  </div>
                </article>
              ))}
            </div>
          )}

          {mode === 'list' && (
            <div className="ui-table-wrap">
              <table className="ui-table">
                <thead>
                  <tr>
                    <th scope="col" className="c-check"><span className="sr-only">انتخاب</span></th>
                    <th scope="col">نام</th>
                    <th scope="col" className="c-num">حجم</th>
                    <th scope="col" className="c-num">نسخه‌ها</th>
                    <th scope="col">آخرین تغییر</th>
                    <th scope="col">وضعیت</th>
                    <th scope="col" className="c-actions"><span className="sr-only">عملیات</span></th>
                  </tr>
                </thead>
                <tbody>
                  {folders.map((f) => (
                    <tr key={f.id}>
                      <td className="c-check" />
                      <td>
                        <button className="ui-row-name" onClick={() => void open(f.id)} disabled={busy}>
                          <span className="ui-row-icon is-folder"><Icon name="folder" size={18} /></span>
                          {f.name}
                        </button>
                      </td>
                      <td className="c-num muted">پوشه</td>
                      <td className="c-num" />
                      <td />
                      <td />
                      <td className="c-actions"><ActionMenu items={folderMenu(f)} label={`عملیات پوشه ${f.name}`} /></td>
                    </tr>
                  ))}
                  {files.map((f) => (
                    <tr key={f.id} className={selectedIds.includes(f.id) ? 'is-selected' : undefined} draggable onDragStart={(e) => { e.dataTransfer.setData('application/x-filehub-file', f.id); e.dataTransfer.effectAllowed = 'move'; }}>
                      <td className="c-check"><input type="checkbox" checked={selectedIds.includes(f.id)} onChange={() => toggleSelected(f.id)} aria-label={`انتخاب ${f.name}`} /></td>
                      <td>
                        <span className="ui-row-name is-static">
                          <span className="ui-row-icon"><Icon name="files" size={18} /></span>
                          {f.name}
                        </span>
                      </td>
                      <td className="c-num">{bytesText(f.sizeBytes)}</td>
                      <td className="c-num">{fa(f.versionCount)}</td>
                      <td>{dateText(f.updatedAt)}</td>
                      <td><StatusPill scanState={f.scanState} /></td>
                      <td className="c-actions">
                        <div className="ui-row-actions">
                          {globalSearch && <button className="btn small" disabled={busy} onClick={() => { setGlobalSearch(false); void open(f.folderId); }}><Icon name="folder" size={15} /> محل فایل</button>}
                          <button className="btn small" disabled={busy || f.scanState !== 'clean' || !f.currentVersionId} onClick={() => void download(f)}>
                            <Icon name="download" size={15} /> دریافت
                          </button>
                          <ActionMenu items={fileMenu(f)} label={`عملیات ${f.name}`} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {empty && (
            <div className="ui-empty">
              <span className="ui-empty-icon"><Icon name="folder" size={26} /></span>
              <strong>{q ? 'موردی با این جست‌وجو پیدا نشد' : 'این پوشه خالی است'}</strong>
              <p>{q ? 'جست‌وجو را تغییر دهید یا عبارت دیگری امتحان کنید.' : 'فایل‌ها را بارگذاری کنید یا یک پوشه بسازید.'}</p>
            </div>
          )}
        </div>
      </div>

      {nameTask && (
        <NameDialog
          title={nameTask.kind === 'new-folder' ? 'پوشه‌ی جدید' : nameTask.kind === 'rename-folder' ? 'تغییر نام پوشه' : 'تغییر نام فایل'}
          label={nameTask.kind === 'new-folder' ? 'نام پوشه' : 'نام جدید'}
          initial={nameTask.kind === 'rename-folder' ? nameTask.folder.name : nameTask.kind === 'rename-file' ? nameTask.file.name : ''}
          confirmLabel={nameTask.kind === 'new-folder' ? 'ایجاد' : 'ذخیره'}
          onSubmit={submitName}
          onClose={() => setNameTask(null)}
        />
      )}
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
