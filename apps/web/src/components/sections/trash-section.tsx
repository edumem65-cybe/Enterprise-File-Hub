'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import '@/app/trash/trash-page.css';

// "Trash" section: deleted files, time left before permanent removal, batch restore and batch purge
// (with a reason and confirmation; the server reports what it could not delete and why).
// Renders only the section body; the dashboard shell provides the frame and the navigation.

type TrashItem = {
  fileId: string;
  name: string;
  sizeBytes: string;
  trashedAt: number;
  ownerId: string;
  purgeAfter?: number;
  purgeEligible?: boolean;
  purgeBlockedBy?: string[];
};

const BLOCK_TEXT: Record<string, string> = {
  retention_period_active: 'مدت نگهداری تمام نشده',
  legal_hold: 'نگهداری قانونی',
  immutable_retention: 'نسخه‌ی قفل‌شده',
  admin_required: 'فقط مدیر ارشد',
  policy_unavailable: 'سیاست در دسترس نیست',
};
const FAIL_TEXT: Record<string, string> = {
  retention_period_active: 'مدت نگهداری به پایان نرسیده است',
  legal_hold: 'تحت نگهداری قانونی است',
  immutable_retention: 'دارای نسخه قفل‌شده است',
  admin_required: 'حذف دائمی فقط برای مدیر ارشد مجاز است',
  retention_protected: 'سیاست نگهداری مانع حذف است',
  not_found: 'فایل یافت نشد یا قبلاً حذف شده است',
  unauthorized: 'مجوز حذف وجود ندارد',
  invalid_state: 'وضعیت فایل اجازه‌ی حذف نمی‌دهد',
};
const fa = (n: number) => new Intl.NumberFormat('fa-IR').format(n);
const when = (ms: number) => new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium' }).format(new Date(ms));

function bytesText(raw: string | number): string {
  const n = Number(raw);
  if (!Number.isFinite(n)) return '—';
  if (n < 1024) return `${fa(n)} بایت`;
  const units = ['کیلوبایت', 'مگابایت', 'گیگابایت', 'ترابایت'];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 }).format(v)} ${units[i]}`;
}

function daysLeft(purgeAfter: number | undefined, now: number): string {
  if (!purgeAfter) return '—';
  const days = Math.ceil((purgeAfter - now) / 86_400_000);
  if (days <= 0) return 'آماده‌ی حذف';
  return `${fa(days)} روز مانده`;
}

export function TrashSection() {
  const [items, setItems] = useState<TrashItem[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ kind: 'error' | 'success' | 'info'; text: string } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const now = Date.now();

  const loadItems = useCallback(async () => {
    setItems(await api<TrashItem[]>('/api/v1/trash'));
    setSelected([]);
  }, []);

  useEffect(() => {
    loadItems()
      .then(() => setLoaded(true))
      .catch((e) => setError(e instanceof ApiError ? e.code : 'بارگذاری سطل زباله انجام نشد.'));
  }, [loadItems]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? items.filter((i) => i.name.toLowerCase().includes(q)) : items;
  }, [items, query]);

  const allChecked = filtered.length > 0 && filtered.every((i) => selected.includes(i.fileId));
  const toggleAll = () => setSelected(allChecked ? [] : filtered.slice(0, 100).map((i) => i.fileId));
  const toggleOne = (id: string, on: boolean) => {
    if (on && selected.length >= 100 && !selected.includes(id)) {
      setNotice({ kind: 'info', text: 'حداکثر ۱۰۰ فایل را می‌توانید هم‌زمان انتخاب کنید.' });
      return;
    }
    setSelected((s) => (on ? (s.includes(id) ? s : [...s, id]) : s.filter((x) => x !== id)));
  };

  const run = async (work: () => Promise<void>, ok: string) => {
    setBusy(true); setNotice(null);
    try {
      await work();
      await loadItems();
      if (ok) setNotice({ kind: 'success', text: ok });
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof ApiError ? e.code : 'عملیات انجام نشد.' });
    } finally {
      setBusy(false);
    }
  };

  const restoreOne = (item: TrashItem) => run(
    () => api(`/api/v1/trash/${item.fileId}/restore`, { method: 'POST', body: '{}' }).then(() => undefined),
    'فایل بازیابی شد',
  );

  const restoreSelected = () => run(async () => {
    const r = await api<{ restored: string[]; failed: { fileId: string; code: string }[] }>('/api/v1/trash/restore-batch', {
      method: 'POST', body: JSON.stringify({ fileIds: selected }),
    });
    if (r.failed.length) setNotice({ kind: 'info', text: `${fa(r.restored.length)} فایل بازیابی شد؛ ${fa(r.failed.length)} فایل به‌دلیل تداخل یا مجوز بازیابی نشد.` });
  }, '');

  const purgeOne = (item: TrashItem) => {
    const reason = window.prompt(`دلیل حذف دائمی «${item.name}» (حداقل ۵ نویسه):`);
    if (!reason || reason.trim().length < 5) return;
    if (!window.confirm('این فایل و همه‌ی نسخه‌هایش برای همیشه حذف می‌شوند. ادامه می‌دهید؟')) return;
    void run(
      () => api(`/api/v1/trash/${item.fileId}`, { method: 'DELETE', body: JSON.stringify({ reason: reason.trim() }) }).then(() => undefined),
      'فایل برای همیشه حذف شد',
    );
  };

  const purgeSelected = () => {
    if (!selected.length) return;
    const reason = window.prompt('دلیل حذف دائمی گروهی (حداقل ۵ نویسه):');
    if (!reason || reason.trim().length < 5) return;
    if (!window.confirm('این فایل‌ها و همه‌ی نسخه‌هایشان برای همیشه حذف می‌شوند. ادامه می‌دهید؟')) return;
    void run(async () => {
      const names = new Map(items.map((i) => [i.fileId, i.name]));
      const r = await api<{ purged: string[]; failed: { fileId: string; code: string }[] }>('/api/v1/trash/purge-batch', {
        method: 'POST', body: JSON.stringify({ fileIds: selected, reason: reason.trim() }),
      });
      if (r.failed.length) {
        const parts = r.failed.slice(0, 5).map((f) => `${names.get(f.fileId) ?? f.fileId.slice(0, 8)}: ${FAIL_TEXT[f.code] ?? f.code}`);
        const more = r.failed.length - parts.length;
        setNotice({
          kind: 'info',
          text: `${fa(r.purged.length)} فایل حذف شد؛ ${fa(r.failed.length)} فایل حذف نشد. ${parts.join(' | ')}${more > 0 ? ` و ${fa(more)} مورد دیگر` : ''}`,
        });
      } else {
        setNotice({ kind: 'success', text: 'فایل‌های انتخاب‌شده برای همیشه حذف شدند' });
      }
    }, '');
  };

  if (error) return <div className="notice error">{error}</div>;
  if (!loaded) return <div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری سطل زباله…</div>;

  const totalBytes = items.reduce((sum, i) => sum + Number(i.sizeBytes), 0);
  const readyToPurge = items.filter((i) => i.purgeEligible).length;

  return (
    <section className="trash-section" aria-label="سطل زباله">
      <div className="trash-summary">
        <div className="trash-stat"><span>فایل‌ها</span><strong>{fa(items.length)}</strong></div>
        <div className="trash-stat"><span>حجم کل</span><strong>{bytesText(totalBytes)}</strong></div>
        <div className="trash-stat"><span>آماده‌ی حذف دائمی</span><strong>{fa(readyToPurge)}</strong></div>
      </div>

      {notice && <div className={notice.kind === 'error' ? 'notice error' : notice.kind === 'success' ? 'notice success' : 'notice'}>{notice.text}</div>}

      <div className="trash-card">
        <div className="trash-tools">
          <input className="trash-search" type="search" placeholder="جست‌وجو در سطل زباله" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="جست‌وجو در سطل زباله" />
          <div className="trash-bulk">
            <span className="trash-count">{fa(selected.length)} انتخاب شده</span>
            <button className="btn small" disabled={busy || selected.length === 0} onClick={() => void restoreSelected()}>بازیابی انتخاب‌ها</button>
            <button className="btn small danger" disabled={busy || selected.length === 0} onClick={purgeSelected}>حذف دائمی انتخاب‌ها</button>
          </div>
        </div>

        <div className="trash-table-wrap">
          <table className="trash-table">
            <thead>
              <tr>
                <th scope="col" className="col-check"><input type="checkbox" checked={allChecked} onChange={toggleAll} aria-label="انتخاب همه" /></th>
                <th scope="col">نام فایل</th>
                <th scope="col">حجم</th>
                <th scope="col">حذف شده در</th>
                <th scope="col">حذف دائمی</th>
                <th scope="col" className="col-actions"><span className="sr-only">عملیات</span></th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => {
                const blocked = item.purgeBlockedBy ?? [];
                return (
                  <tr key={item.fileId}>
                    <td className="col-check"><input type="checkbox" checked={selected.includes(item.fileId)} onChange={(e) => toggleOne(item.fileId, e.target.checked)} aria-label={`انتخاب ${item.name}`} /></td>
                    <td><span className="trash-file"><span className="trash-file-icon" aria-hidden="true">▤</span><strong>{item.name}</strong></span></td>
                    <td>{bytesText(item.sizeBytes)}</td>
                    <td>{when(item.trashedAt)}</td>
                    <td>
                      <span className={item.purgeEligible ? 'trash-left is-ready' : 'trash-left'}>{daysLeft(item.purgeAfter, now)}</span>
                      {blocked.length > 0 && <small className="trash-blocked">{blocked.map((b) => BLOCK_TEXT[b] ?? 'محدودیت نگهداری').join('، ')}</small>}
                    </td>
                    <td className="col-actions">
                      <div className="trash-actions">
                        <button className="btn small" disabled={busy} onClick={() => void restoreOne(item)}>بازیابی</button>
                        <button className="btn small danger" disabled={busy || item.purgeEligible === false} onClick={() => purgeOne(item)}>حذف دائمی</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {filtered.length === 0 && (
            <div className="trash-empty">
              <span className="trash-empty-icon" aria-hidden="true">⌫</span>
              <strong>{items.length === 0 ? 'سطل زباله خالی است' : 'فایلی با این جست‌وجو پیدا نشد'}</strong>
              <p>{items.length === 0 ? 'فایل‌های حذف‌شده اینجا می‌مانند تا در صورت نیاز بازیابی شوند.' : 'جست‌وجو را تغییر دهید.'}</p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
