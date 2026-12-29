'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import type { Role } from '@/lib/sections';
import '@/app/access-requests/access-requests-page.css';

// "Access requests" section: requests waiting for your decision (incoming) and requests you sent (outgoing).
// Renders only the section body; the dashboard shell provides the frame and the navigation.

type AccessRequest = {
  id: string;
  fileId: string;
  requesterId: string;
  ownerId: string;
  permissions: string[];
  reason: string;
  status: 'pending' | 'approved' | 'denied' | 'cancelled';
  decidedBy: string | null;
  decidedAt: number | null;
  createdAt: number;
};
type Tab = 'incoming' | 'outgoing';

const fa = (n: number) => new Intl.NumberFormat('fa-IR').format(n);
const when = (ms: number) => new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms));
const short = (id: string) => id.slice(0, 8);
const PERM_TEXT: Record<string, string> = { VIEW: 'مشاهده', DOWNLOAD: 'دریافت' };
const STATUS_TEXT: Record<string, string> = { pending: 'در انتظار', approved: 'تأییدشده', denied: 'ردشده', cancelled: 'لغوشده' };

export function AccessRequestsSection({ role, userId }: { role: Role; userId: string }) {
  const [requests, setRequests] = useState<AccessRequest[]>([]);
  const [tab, setTab] = useState<Tab>('incoming');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const loadRequests = useCallback(async () => {
    setRequests(await api<AccessRequest[]>('/api/v1/access-requests'));
    setLoaded(true);
  }, []);

  useEffect(() => {
    loadRequests().catch((e) => setError(e instanceof ApiError ? e.code : 'بارگذاری درخواست‌ها انجام نشد.'));
  }, [loadRequests]);

  const incoming = useMemo(() => requests.filter((r) => r.requesterId !== userId), [requests, userId]);
  const outgoing = useMemo(() => requests.filter((r) => r.requesterId === userId), [requests, userId]);
  const pendingIncoming = incoming.filter((r) => r.status === 'pending').length;
  const list = tab === 'incoming' ? incoming : outgoing;

  const canDecide = (r: AccessRequest) => r.status === 'pending' && (role !== 'user' || r.ownerId === userId);

  const decide = async (r: AccessRequest, approved: boolean) => {
    if (!window.confirm(approved ? 'این درخواست تأیید و دسترسی داده شود؟' : 'این درخواست رد شود؟')) return;
    setBusy(true); setNotice(null);
    try {
      await api(`/api/v1/access-requests/${r.id}/decision`, { method: 'POST', body: JSON.stringify({ approved }) });
      await loadRequests();
      setNotice({ kind: 'success', text: approved ? 'درخواست تأیید شد.' : 'درخواست رد شد.' });
    } catch (e) {
      setNotice({ kind: 'error', text: e instanceof ApiError ? e.code : 'ثبت تصمیم انجام نشد.' });
    } finally {
      setBusy(false);
    }
  };

  if (error) return <div className="notice error">{error}</div>;
  if (!loaded) return <div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری درخواست‌ها…</div>;

  return (
    <section className="ar-section" aria-label="درخواست‌های دسترسی">
      <div className="ar-summary">
        <div className="ar-stat is-alert"><span>در انتظار تصمیم شما</span><strong>{fa(pendingIncoming)}</strong></div>
        <div className="ar-stat"><span>درخواست‌های دریافتی</span><strong>{fa(incoming.length)}</strong></div>
        <div className="ar-stat"><span>درخواست‌های ارسالی</span><strong>{fa(outgoing.length)}</strong></div>
      </div>

      <div className="ar-tabs" role="tablist" aria-label="نوع درخواست">
        <button role="tab" aria-selected={tab === 'incoming'} className={tab === 'incoming' ? 'chip active' : 'chip'} onClick={() => setTab('incoming')}>
          دریافتی <span className="chip-count">{fa(incoming.length)}</span>
        </button>
        <button role="tab" aria-selected={tab === 'outgoing'} className={tab === 'outgoing' ? 'chip active' : 'chip'} onClick={() => setTab('outgoing')}>
          ارسالی <span className="chip-count">{fa(outgoing.length)}</span>
        </button>
      </div>

      {notice && <div className={notice.kind === 'error' ? 'notice error' : 'notice success'}>{notice.text}</div>}

      <div className="ar-card">
        <ul className="ar-list">
          {list.map((r) => (
            <li key={r.id} className="ar-item">
              <span className="ar-avatar" aria-hidden="true">{short(tab === 'incoming' ? r.requesterId : r.ownerId).slice(0, 1).toUpperCase()}</span>
              <div className="ar-body">
                <strong>{tab === 'incoming' ? `درخواست از کاربر ${short(r.requesterId)}` : `درخواست برای فایل ${short(r.fileId)}`}</strong>
                <p className="ar-reason">{r.reason}</p>
                <small>{r.permissions.map((p) => PERM_TEXT[p] ?? p).join('، ')} · {when(r.createdAt)}</small>
              </div>
              <div className="ar-side">
                <span className={`ar-status status-${r.status}`}>{STATUS_TEXT[r.status] ?? r.status}</span>
                {canDecide(r) && tab === 'incoming' && (
                  <div className="ar-actions">
                    <button className="btn small primary" disabled={busy} onClick={() => void decide(r, true)}>تأیید</button>
                    <button className="btn small danger" disabled={busy} onClick={() => void decide(r, false)}>رد</button>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>

        {list.length === 0 && (
          <div className="ar-empty">
            <span className="ar-empty-icon" aria-hidden="true">↗</span>
            <strong>{tab === 'incoming' ? 'درخواست دریافتی ندارید' : 'درخواستی ارسال نکرده‌اید'}</strong>
            <p>{tab === 'incoming' ? 'وقتی کسی دسترسی بیشتری بخواهد، اینجا نمایش داده می‌شود.' : 'اگر برای فایلی دسترسی بیشتری لازم دارید، از همان فایل درخواست را ثبت کنید.'}</p>
          </div>
        )}
      </div>
    </section>
  );
}
