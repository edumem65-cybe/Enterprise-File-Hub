'use client';

import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { Dialog } from '@/components/ui-primitives';

// File versions: list, download, preview, restore, compare, batch download (ZIP) and batch purge with reason.
// Same endpoints and rules as the previous file screen. The server keeps the current version and protected
// versions; a purge reports what it could not delete.

type Version = { id: string; versionNo: number; sizeBytes: string; scanState: string; createdBy: string; current: boolean; createdAt?: number };
type Diff = { leftVersionNo: number; rightVersionNo: number; diff: string; format: string };

const fa = (n: number) => new Intl.NumberFormat('fa-IR').format(n);
const size = (n: string | number) => {
  const v = Number(n);
  if (!Number.isFinite(v)) return '—';
  if (v < 1024) return `${fa(v)} بایت`;
  const units = ['کیلوبایت', 'مگابایت', 'گیگابایت', 'ترابایت'];
  let x = v / 1024, i = 0;
  while (x >= 1024 && i < units.length - 1) { x /= 1024; i++; }
  return `${new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 }).format(x)} ${units[i]}`;
};
const scanText: Record<string, string> = { clean: 'سالم', queued: 'در صف اسکن', scanning: 'در حال اسکن', rejected: 'رد شده', failed: 'خطای اسکن' };
const when = (ms?: number) => (ms ? new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms)) : '—');
const errText = (e: unknown) => (e instanceof ApiError ? e.code : e instanceof Error ? e.message : 'خطای نامشخص');

export function VersionsDialog({ file, onClose, onChanged }: { file: { id: string; name: string }; onClose: () => void; onChanged: () => void }) {
  const [versions, setVersions] = useState<Version[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [diff, setDiff] = useState<Diff | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = async () => setVersions(await api<Version[]>(`/api/v1/files/${file.id}/versions`));
  useEffect(() => { load().catch((e) => setError(errText(e))); }, [file.id]);

  const run = async (work: () => Promise<void>, ok: string) => {
    setBusy(true); setError(''); setNotice('');
    try { await work(); setNotice(ok); onChanged(); }
    catch (e) { setError(errText(e)); }
    finally { setBusy(false); }
  };

  const toggle = (id: string, on: boolean) => setSelected((old) => on ? (old.includes(id) || old.length >= 50 ? old : [...old, id]) : old.filter((x) => x !== id));

  const download = (id: string) => run(async () => {
    const r = await api<{ url: string }>(`/api/v1/versions/${id}/download-url`, { method: 'POST', body: '{}' });
    window.location.assign(r.url);
  }, '');

  const preview = (id: string) => run(async () => {
    const popup = window.open('about:blank', '_blank');
    if (!popup) throw new Error('باز شدن پنجره‌ی جدید را در مرورگر مجاز کنید.');
    popup.opener = null;
    try {
      const r = await api<{ url: string }>(`/api/v1/versions/${id}/preview-url`, { method: 'POST', body: '{}' });
      popup.location.assign(r.url);
    } catch (e) { popup.close(); throw e; }
  }, '');

  const restore = (v: Version) => {
    if (!window.confirm(`نسخه ${fa(v.versionNo)} به‌عنوان نسخه‌ی جاری بازیابی شود؟`)) return;
    void run(async () => { await api(`/api/v1/files/${file.id}/versions/${v.id}/restore`, { method: 'POST', body: '{}' }); await load(); }, 'نسخه بازیابی شد');
  };

  const downloadZip = () => {
    if (!selected.length) return;
    window.location.assign(`/files-versions-zip?${new URLSearchParams({ fileId: file.id, ids: selected.join(',') })}`);
  };

  const purge = () => {
    if (!selected.length) return;
    if (reason.trim().length < 5) { setError('دلیل حذف باید حداقل ۵ نویسه باشد.'); return; }
    if (!window.confirm('نسخه‌های انتخاب‌شده برای همیشه حذف می‌شوند. نسخه‌ی جاری و نسخه‌های محافظت‌شده حذف نمی‌شوند. ادامه می‌دهید؟')) return;
    void run(async () => {
      const r = await api<{ purged: string[]; failed: { versionId: string; code: string }[] }>(`/api/v1/files/${file.id}/versions/purge-batch`, {
        method: 'POST', body: JSON.stringify({ versionIds: selected, reason: reason.trim() }),
      });
      setSelected([]); setDiff(null); setReason('');
      await load();
      setNotice(`${fa(r.purged.length)} نسخه حذف شد؛ ${fa(r.failed.length)} نسخه محافظت شد.`);
    }, '');
  };

  const compare = () => {
    if (selected.length !== 2) return;
    void run(async () => {
      const p = new URLSearchParams({ left: selected[0]!, right: selected[1]! });
      setDiff(await api<Diff>(`/api/v1/files/${file.id}/versions/compare?${p}`));
    }, 'مقایسه آماده شد');
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <Dialog title={`نسخه‌های ${file.name}`} onClose={onClose}>
        <div className="modal-body">
          {error && <div className="notice error">{error}</div>}
          {notice && <div className="notice success">{notice}</div>}
          <div className="actions" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
            <button className="btn small" disabled={!selected.length || busy} onClick={downloadZip}>دریافت گروهی ({fa(selected.length)})</button>
            <button className="btn small" disabled={selected.length !== 2 || busy} onClick={compare}>مقایسه دو نسخه</button>
            <label className="field" style={{ flex: 1, minWidth: 220 }}>دلیل حذف نسخه‌های تاریخی
              <input className="input" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="حداقل ۵ نویسه؛ در گزارش حسابرسی ثبت می‌شود" />
            </label>
            <button className="btn small danger" disabled={!selected.length || reason.trim().length < 5 || busy} onClick={purge}>حذف نسخه‌های انتخاب‌شده</button>
          </div>
          <div className="table-wrap">
            <table>
              <thead><tr><th></th><th>نسخه</th><th>حجم</th><th>وضعیت</th><th>جاری</th><th>ثبت</th><th>عملیات</th></tr></thead>
              <tbody>
                {versions.map((v) => (
                  <tr key={v.id}>
                    <td><input type="checkbox" aria-label={`انتخاب نسخه ${fa(v.versionNo)}`} checked={selected.includes(v.id)} disabled={!selected.includes(v.id) && selected.length >= 50} onChange={(e) => toggle(v.id, e.target.checked)} /></td>
                    <td>نسخه {fa(v.versionNo)}</td>
                    <td>{size(v.sizeBytes)}</td>
                    <td>{scanText[v.scanState] ?? v.scanState}</td>
                    <td>{v.current ? 'بله' : 'خیر'}</td>
                    <td>{when(v.createdAt)}</td>
                    <td>
                      <div className="actions">
                        <button className="btn small" disabled={v.scanState !== 'clean' || busy} onClick={() => void download(v.id)}>دریافت</button>
                        {v.scanState === 'clean' && <button className="btn small" disabled={busy} onClick={() => void preview(v.id)}>پیش‌نمایش</button>}
                        {!v.current && <button className="btn small" disabled={busy} onClick={() => restore(v)}>بازیابی</button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!versions.length && <div className="empty">نسخه‌ای وجود ندارد.</div>}
          </div>
          {diff && (
            <div className="panel" style={{ marginTop: 14, padding: 14 }}>
              <strong>مقایسه نسخه {fa(diff.leftVersionNo)} و {fa(diff.rightVersionNo)}</strong>
              <pre className="version-diff" dir="auto">{diff.diff}</pre>
              <div className="muted">مقایسه‌ی محتوایی فقط برای فایل‌های متنی UTF-8 (متن، CSV، JSON) تا ۲۵۶ کیلوبایت برای هر نسخه انجام می‌شود.</div>
            </div>
          )}
        </div>
      </Dialog>
    </div>
  );
}
