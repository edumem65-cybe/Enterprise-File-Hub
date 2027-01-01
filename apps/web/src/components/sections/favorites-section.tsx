'use client';

import { useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { Icon } from '@/components/icons';
import '@/app/favorites/files-lists.css';
import '@/components/item-actions.css';

// "Favourites" section: only the files the person marked as favourites. Download, remove from favourites, search.
// Renders only the section body; the dashboard shell provides the frame and the navigation.

type FileItem = {
  id: string;
  name: string;
  sizeBytes: string;
  scanState: string;
  currentVersionId: string | null;
  updatedAt: number;
};

const fa = (n: number) => new Intl.NumberFormat('fa-IR').format(n);
const dateText = (ms: number) => new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium' }).format(new Date(ms));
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

export function FavoritesSection() {
  const [files, setFiles] = useState<FileItem[]>([]);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [loaded, setLoaded] = useState(false);

  const load = async () => {
    setFiles(await api<FileItem[]>('/api/v1/favorites'));
    setLoaded(true);
  };

  useEffect(() => {
    load().catch((e) => setError(e instanceof ApiError ? e.code : 'بارگذاری علاقه‌مندی‌ها انجام نشد.'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? files.filter((f) => f.name.toLowerCase().includes(q)) : files;
  }, [files, query]);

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

  const unfavorite = async (file: FileItem) => {
    setBusy(true); setNotice(null);
    try {
      await api(`/api/v1/files/${file.id}/favorite`, { method: 'PUT', body: JSON.stringify({ enabled: false }) });
      await load();
      setNotice({ kind: 'success', text: 'از علاقه‌مندی‌ها حذف شد' });
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof ApiError ? e.code : 'تغییر علاقه‌مندی انجام نشد.' });
    } finally {
      setBusy(false);
    }
  };

  if (error) return <div className="notice error">{error}</div>;
  if (!loaded) return <div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری…</div>;

  return (
    <section className="fl-section" aria-label="علاقه‌مندی‌ها">
      <div className="fl-tools">
        <label className="ui-search" style={{ flex: 1 }}>
          <Icon name="search" size={17} />
          <input type="search" placeholder="جست‌وجو در علاقه‌مندی‌ها" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="جست‌وجو" />
        </label>
        <span className="muted">{fa(files.length)} مورد</span>
      </div>

      {notice && <div className={notice.kind === 'error' ? 'notice error' : 'notice success'}>{notice.text}</div>}

      <div className="fl-card">
        <ul className="fl-list">
          {shown.map((file) => (
            <li key={file.id} className="fl-item">
              <span className="fl-icon" aria-hidden="true"><Icon name="favorites" size={18} /></span>
              <div className="fl-body">
                <strong>{file.name}</strong>
                <small>{bytesText(file.sizeBytes)} · {dateText(file.updatedAt)}</small>
              </div>
              <span className={`fl-scan scan-${file.scanState}`}>{SCAN_TEXT[file.scanState] ?? file.scanState}</span>
              <div className="ia-row">
                <button type="button" className="ia-btn" title="دریافت" aria-label="دریافت" disabled={busy || file.scanState !== 'clean' || !file.currentVersionId} onClick={() => void download(file)}>
                  <Icon name="download" size={16} />
                </button>
                <button type="button" className="ia-btn is-danger" title="حذف از علاقه‌مندی‌ها" aria-label="حذف از علاقه‌مندی‌ها" disabled={busy} onClick={() => void unfavorite(file)}>
                  <Icon name="x" size={16} />
                </button>
              </div>
            </li>
          ))}
        </ul>

        {shown.length === 0 && (
          <div className="fl-empty">
            <span className="fl-empty-icon" aria-hidden="true"><Icon name="favorites" size={24} /></span>
            <strong>{files.length === 0 ? 'هنوز فایلی را علاقه‌مند نکرده‌اید' : 'موردی با این جست‌وجو پیدا نشد'}</strong>
            <p>{files.length === 0 ? 'با دکمه‌ی ★ کنار هر فایل در «فایل‌های من»، آن را اینجا می‌بینید.' : 'عبارت دیگری را امتحان کنید.'}</p>
          </div>
        )}
      </div>
    </section>
  );
}
