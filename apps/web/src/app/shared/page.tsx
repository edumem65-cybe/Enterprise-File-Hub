'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, setCsrfToken } from '@/lib/api';
import { AppShell, type Role } from '@/components/app-shell';
import './shared-page.css';

// Shared with me: folders and files that an owner or manager explicitly shared with this account.
type Me = { user: { id: string; role: Role; firstName: string; lastName: string; email: string }; csrfToken: string };
type SharedFolder = { id: string; parentId: string | null; ownerId: string; name: string; pathIds: string };
type SharedFile = {
  id: string;
  name: string;
  folderId: string;
  sizeBytes: string;
  scanState: string;
  versionCount: number;
  currentVersionId: string | null;
  updatedAt: number;
};
type View =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; me: Me };

const fa = (n: number) => new Intl.NumberFormat('fa-IR').format(n);
const when = (ms: number) => new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium' }).format(new Date(ms));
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

export default function SharedPage() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [folders, setFolders] = useState<SharedFolder[]>([]);
  const [files, setFiles] = useState<SharedFile[]>([]);
  const [tab, setTab] = useState<'files' | 'folders'>('files');
  const [query, setQuery] = useState('');
  const [notice, setNotice] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setView({ kind: 'loading' });
    try {
      const me = await api<Me>('/api/v1/auth/me');
      setCsrfToken(me.csrfToken);
      const [f, d] = await Promise.all([
        api<SharedFile[]>('/api/v1/shared-files'),
        api<SharedFolder[]>('/api/v1/shared-folders'),
      ]);
      setFiles(f);
      setFolders(d);
      setView({ kind: 'ready', me });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setView({ kind: 'signed-out' }); return; }
      setView({ kind: 'error', message: e instanceof ApiError ? e.code : 'بارگذاری موارد اشتراکی انجام نشد.' });
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const q = query.trim().toLowerCase();
  const shownFiles = useMemo(() => files.filter((f) => !q || f.name.toLowerCase().includes(q)), [files, q]);
  const shownFolders = useMemo(() => folders.filter((f) => !q || f.name.toLowerCase().includes(q)), [folders, q]);

  const download = async (file: SharedFile) => {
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
    return <div className="app-standalone"><div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری موارد اشتراکی…</div></div>;
  }
  if (view.kind === 'signed-out') {
    return <div className="app-standalone"><div className="empty-state"><strong>ابتدا وارد شوید</strong><p>برای دیدن موارد اشتراکی وارد حساب خود شوید.</p><div className="empty-state-action"><a className="btn primary" href="/login">ورود</a></div></div></div>;
  }
  if (view.kind === 'error') {
    return <div className="app-standalone"><div className="notice error">{view.message} <button className="btn small" onClick={() => void load()}>تلاش دوباره</button></div></div>;
  }

  const { me } = view;
  const total = files.length + folders.length;

  return (
    <AppShell
      active="shared"
      title="اشتراک‌گذاری‌شده با من"
      description="فایل‌ها و پوشه‌هایی که دیگران با شما به اشتراک گذاشته‌اند."
      role={me.user.role}
      userName={`${me.user.firstName} ${me.user.lastName}`.trim()}
      userEmail={me.user.email}
      onSignOut={async () => { await api('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined); setCsrfToken(null); window.location.assign('/login'); }}
    >
      <div className="shared-summary">
        <div className="shared-stat"><span>فایل‌ها</span><strong>{fa(files.length)}</strong></div>
        <div className="shared-stat"><span>پوشه‌ها</span><strong>{fa(folders.length)}</strong></div>
        <div className="shared-stat"><span>کل موارد</span><strong>{fa(total)}</strong></div>
      </div>

      {notice && <div className={notice.kind === 'error' ? 'notice error' : 'notice success'}>{notice.text}</div>}

      <div className="shared-card">
        <div className="shared-tools">
          <div className="shared-tabs" role="tablist" aria-label="نوع مورد">
            <button role="tab" aria-selected={tab === 'files'} className={tab === 'files' ? 'chip active' : 'chip'} onClick={() => setTab('files')}>
              فایل‌ها <span className="chip-count">{fa(files.length)}</span>
            </button>
            <button role="tab" aria-selected={tab === 'folders'} className={tab === 'folders' ? 'chip active' : 'chip'} onClick={() => setTab('folders')}>
              پوشه‌ها <span className="chip-count">{fa(folders.length)}</span>
            </button>
          </div>
          <input
            className="shared-search"
            type="search"
            placeholder="جست‌وجو در نام موارد"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="جست‌وجو در موارد اشتراکی"
          />
        </div>

        {tab === 'files' && (
          <ul className="shared-list">
            {shownFiles.map((file) => (
              <li key={file.id} className="shared-item">
                <span className="shared-icon" aria-hidden="true">▤</span>
                <div className="shared-body">
                  <strong>{file.name}</strong>
                  <small>{bytesText(file.sizeBytes)} · {fa(file.versionCount)} نسخه</small>
                </div>
                <span className={`shared-scan scan-${file.scanState}`}>{SCAN_TEXT[file.scanState] ?? file.scanState}</span>
                <button
                  className="btn small"
                  disabled={busy || file.scanState !== 'clean' || !file.currentVersionId}
                  onClick={() => void download(file)}
                  title={file.scanState !== 'clean' ? 'تا پایان بررسی امنیتی دریافت ممکن نیست' : undefined}
                >
                  دریافت
                </button>
              </li>
            ))}
            {shownFiles.length === 0 && <li className="shared-empty-row">فایلی با این جست‌وجو پیدا نشد.</li>}
          </ul>
        )}

        {tab === 'folders' && (
          <ul className="shared-list">
            {shownFolders.map((folder) => (
              <li key={folder.id} className="shared-item">
                <span className="shared-icon is-folder" aria-hidden="true">▰</span>
                <div className="shared-body">
                  <strong>{folder.name}</strong>
                  <small>پوشه‌ی اشتراکی</small>
                </div>
                <a className="btn small" href="/">باز کردن در فضای کاری</a>
              </li>
            ))}
            {shownFolders.length === 0 && <li className="shared-empty-row">پوشه‌ای با این جست‌وجو پیدا نشد.</li>}
          </ul>
        )}

        {total === 0 && (
          <div className="shared-empty">
            <span className="shared-empty-icon" aria-hidden="true">⇄</span>
            <strong>هنوز موردی با شما به اشتراک گذاشته نشده است</strong>
            <p>وقتی کسی فایل یا پوشه‌ای را با شما به اشتراک بگذارد، اینجا نمایش داده می‌شود.</p>
          </div>
        )}
      </div>
    </AppShell>
  );
}
