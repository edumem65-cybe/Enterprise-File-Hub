'use client';

import { useCallback, useState, type DragEvent } from 'react';
import { api, ApiError, uploadTus, type UploadProgress } from '@/lib/api';
import './upload-manager.css';

// Upload zone in the new design. Uses the same resumable upload function as the main screen (uploadTus),
// so the transport and the server contract stay unchanged. Files added at the root land in a
// "بارگذاری‌ها" folder, as before. The destination is always a folder id.
const ROOT_UPLOAD_FOLDER = 'بارگذاری‌ها';

const fa = (n: number) => new Intl.NumberFormat('fa-IR').format(Math.round(n));
function bytesText(n: number): string {
  if (n < 1024) return `${fa(n)} بایت`;
  const units = ['کیلوبایت', 'مگابایت', 'گیگابایت'];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 }).format(v)} ${units[i]}`;
}

// Returns the folder that receives the upload: the current folder, or the root upload folder (created when missing).
async function resolveDestination(folderId: string | null): Promise<string> {
  if (folderId) return folderId;
  const root = await api<{ folders: { id: string; name: string }[] }>('/api/v1/folders');
  const existing = root.folders.find((f) => f.name === ROOT_UPLOAD_FOLDER);
  if (existing) return existing.id;
  const created = await api<{ folderId: string }>('/api/v1/folders', { method: 'POST', body: JSON.stringify({ parentId: null, name: ROOT_UPLOAD_FOLDER }) });
  return created.folderId;
}

export function UploadZone({ folderId, onUploaded }: { folderId: string | null; onUploaded: (destination: string | null) => void }) {
  const [dragging, setDragging] = useState(false);
  const [items, setItems] = useState<UploadProgress[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>('');

  const track = useCallback((p: UploadProgress) => {
    setItems((old) => {
      const next = [...old];
      const index = next.findIndex((x) => x.name === p.name);
      if (index >= 0) next[index] = p; else next.push(p);
      return next.slice(-8);
    });
  }, []);

  const send = async (files: File[]) => {
    if (!files.length || busy) return;
    setBusy(true); setNotice('');
    try {
      const destination = await resolveDestination(folderId);
      for (const file of files) {
        try {
          await uploadTus(file, destination, track);
        } catch (e) {
          const message = e instanceof ApiError ? e.code : 'ارسال ناموفق بود';
          setItems((old) => [...old, { name: file.name, sent: 0, total: file.size, state: 'error', message } as UploadProgress].slice(-8));
        }
      }
      setNotice('بارگذاری تمام شد؛ فایل‌ها پس از بررسی امنیتی قابل دریافت می‌شوند.');
      onUploaded(destination);
    } catch (e) {
      setNotice(e instanceof ApiError ? e.code : 'بارگذاری انجام نشد.');
    } finally {
      setBusy(false);
    }
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    void send(Array.from(e.dataTransfer.files));
  };

  return (
    <section className="up-zone-wrap" aria-label="بارگذاری فایل">
      <div
        className={dragging ? 'up-zone is-drag' : 'up-zone'}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
        onDrop={onDrop}
      >
        <span className="up-zone-icon" aria-hidden="true">↑</span>
        <div className="up-zone-text">
          <strong>فایل‌ها را اینجا رها کنید</strong>
          <small>یا انتخاب فایل از دستگاه؛ ارسال قابل ادامه است</small>
        </div>
        <label className={busy ? 'btn primary up-pick is-busy' : 'btn primary up-pick'}>
          انتخاب فایل
          <input type="file" multiple hidden disabled={busy} onChange={(e) => { const chosen = Array.from(e.target.files ?? []); e.target.value = ''; void send(chosen); }} />
        </label>
      </div>

      {notice && <div className="up-notice">{notice}</div>}

      {items.length > 0 && (
        <ul className="up-list" aria-live="polite">
          {items.map((u, i) => {
            const pct = u.total > 0 ? Math.min(100, Math.round((u.sent / u.total) * 100)) : 0;
            const failed = u.state === 'error';
            const done = u.state === 'complete';
            return (
              <li key={`${u.name}-${i}`} className={failed ? 'up-item is-error' : done ? 'up-item is-done' : 'up-item'}>
                <div className="up-item-head">
                  <strong>{u.name}</strong>
                  <span>{failed ? (u.message ?? 'خطا') : done ? 'ارسال شد' : `${fa(pct)}٪ · ${bytesText(u.sent)} از ${bytesText(u.total)}`}</span>
                </div>
                {!failed && <div className="up-bar"><span style={{ width: `${done ? 100 : pct}%` }} /></div>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
