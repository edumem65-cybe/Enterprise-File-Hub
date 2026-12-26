'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, setCsrfToken } from '@/lib/api';
import { AppShell, type Role } from '@/components/app-shell';
import './trash-page.css';

// Trash in the new design: deleted files, time left before permanent removal, batch restore and purge.
type Me = { user: { id: string; role: Role; firstName: string; lastName: string; email: string }; csrfToken: string };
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
type View =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; me: Me };

const BLOCK_TEXT: Record<string, string> = {
  retention_period_active: 'مدت نگهداری تمام نشده',
  legal_hold: 'نگهداری قانونی',
  immutable_retention: 'نسخه‌ی قفل‌شده',
  admin_required: 'فقط مدیر ارشد',
  policy_unavailable: 'سیاست در دسترس نیست',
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

export default function TrashPage() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [items, setItems] = useState<TrashItem[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const now = Date.now();

  const loadItems = useCallback(async () => {
    setItems(await api<TrashItem[]>('/api/v1/trash'));
    setSelected([]);
  }, []);

  const load = useCallback(async () => {
    setView({ kind: 'loading' });
    try {
      const me = await api<Me>('/api/v1/auth/me');
      setCsrfToken(me.csrfToken);
      setView({ kind: 'ready', me });
      await loadItems();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setView({ kind: 'signed-out' }); return; }
      setView({ kind: 'error', message: e instanceof ApiError ? e.code : 'بارگذاری سطل زباله انجام نشد.' });
    }
  }, [loadItems]);

  useEffect(() => { void load(); }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? items.filter((i) => i.name.toLowerCase().includes(q)) : items;
  }, [items, query]);

  const allChecked = filtered.length > 0 && filtered.every((i) => selected.includes(i.fileId));
  const toggleAll = () => setSelected(allChecked ? [] : filtered.map((i) => i.fileId));
  const toggleOne = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const run = async (work: () => Promise<void>, ok: string) => {
    setBusy(true); setNotice(null);
    try {
      await work();
      await loadItems();
      setNotice({ kind: 'success', text: ok });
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

  const restoreSelected = () => run(
    () => api('/api/v1/trash/restore-batch', { method: 'POST', body: JSON.stringify({ fileIds: selected }) }).then(() => undefined),
    `${fa(selected.length)} فایل بازیابی شد`,
  );

  const purgeOne = (item: TrashItem) => {
    const reason = window.prompt(`دلیل حذف دائمی «${item.name}» (حداقل ۵ نویسه):`);
    if (!reason || reason.trim().length < 5) return;
    if (!window.confirm('این فایل و همه‌ی نسخه‌هایش برای همیشه حذف می‌شوند. ادامه می‌دهید؟')) return;
    void run(
      () => api(`/api/v1/trash/${item.fileId}`, { method: 'DELETE', body: JSON.stringify({ reason: reason.trim() }) }).then(() => undefined),
      'فایل برای همیشه حذف شد',
    );
  };

  if (view.kind === 'loading') {
    return <div className="app-standalone"><div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری سطل زباله…</div></div>;
  }
  if (view.kind === 'signed-out') {
    return <div className="app-standalone"><div className="empty-state"><strong>ابتدا وارد شوید</strong><p>برای دیدن سطل زباله وارد حساب خود شوید.</p><div className="empty-state-action"><a className="btn primary" href="/login">ورود</a></div></div></div>;
  }
  if (view.kind === 'error') {
    return <div className="app-standalone"><div className="notice error">{view.message} <button className="btn small" onClick={() => void load()}>تلاش دوباره</button></div></div>;
  }

  const { me } = view;
  const totalBytes = items.reduce((sum, i) => sum + Number(i.sizeBytes), 0);
  const readyToPurge = items.filter((i) => i.purgeEligible).length;

  return (
    <AppShell
      active="trash"
      title="سطل زباله"
      description="فایل‌های حذف‌شده تا پایان مدت نگهداری قابل بازیابی‌اند."
      role={me.user.role}
      userName={`${me.user.firstName} ${me.user.lastName}`.trim()}
      userEmail={me.user.email}
      onSignOut={async () => { await api('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined); setCsrfToken(null); window.location.assign('/login'); }}
    >
      <div className="trash-summary">
        <div className="trash-stat"><span>فایل‌ها</span><strong>{fa(items.length)}</strong></div>
        <div className="trash-stat"><span>حجم کل</span><strong>{bytesText(totalBytes)}</strong></div>
        <div className="trash-stat"><span>آماده‌ی حذف دائمی</span><strong>{fa(readyToPurge)}</strong></div>
      </div>

      {notice && <div className={notice.kind === 'error' ? 'notice error' : 'notice success'}>{notice.text}</div>}

      <div className="trash-card">
        <div className="trash-tools">
          <input
            className="trash-search"
            type="search"
            placeholder="جست‌وجو در سطل زباله"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="جست‌وجو در سطل زباله"
          />
          <div className="trash-bulk">
            <span className="trash-count">{fa(selected.length)} انتخاب شده</span>
            <button className="btn small" disabled={busy || selected.length === 0} onClick={() => void restoreSelected()}>بازیابی انتخاب‌ها</button>
          </div>
        </div>

        <div className="trash-table-wrap">
          <table className="trash-table">
            <thead>
              <tr>
                <th scope="col" className="col-check">
                  <input type="checkbox" checked={allChecked} onChange={toggleAll} aria-label="انتخاب همه" />
                </th>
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
                    <td className="col-check">
                      <input type="checkbox" checked={selected.includes(item.fileId)} onChange={() => toggleOne(item.fileId)} aria-label={`انتخاب ${item.name}`} />
                    </td>
                    <td>
                      <span className="trash-file"><span className="trash-file-icon" aria-hidden="true">▤</span><strong>{item.name}</strong></span>
                    </td>
                    <td>{bytesText(item.sizeBytes)}</td>
                    <td>{when(item.trashedAt)}</td>
                    <td>
                      <span className={item.purgeEligible ? 'trash-left is-ready' : 'trash-left'}>{daysLeft(item.purgeAfter, now)}</span>
                      {blocked.length > 0 && <small className="trash-blocked">{blocked.map((b) => BLOCK_TEXT[b] ?? 'محدودیت نگهداری').join('، ')}</small>}
                    </td>
                    <td className="col-actions">
                      <div className="trash-actions">
                        <button className="btn small" disabled={busy} onClick={() => void restoreOne(item)}>بازیابی</button>
                        <button className="btn small danger" disabled={busy || item.purgeEligible === false} onClick={() => purgeOne(item)} title={blocked.length ? 'حذف دائمی هنوز مجاز نیست' : undefined}>حذف دائمی</button>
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
    </AppShell>
  );
}
