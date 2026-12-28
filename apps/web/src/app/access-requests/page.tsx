'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, setCsrfToken } from '@/lib/api';
import { AppShell, type Role } from '@/components/app-shell';
import './access-requests-page.css';

// Access requests in the new design: incoming requests to decide, and the requests you sent.
type Me = { user: { id: string; role: Role; firstName: string; lastName: string; email: string }; csrfToken: string };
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
type View =
  | { kind: 'loading' }
  | { kind: 'signed-out' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; me: Me };
type Tab = 'incoming' | 'outgoing';

const fa = (n: number) => new Intl.NumberFormat('fa-IR').format(n);
const when = (ms: number) => new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms));
const short = (id: string) => id.slice(0, 8);
const PERM_TEXT: Record<string, string> = { VIEW: 'مشاهده', DOWNLOAD: 'دریافت' };
const STATUS_TEXT: Record<string, string> = { pending: 'در انتظار', approved: 'تأییدشده', denied: 'ردشده', cancelled: 'لغوشده' };

export default function AccessRequestsPage() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [requests, setRequests] = useState<AccessRequest[]>([]);
  const [tab, setTab] = useState<Tab>('incoming');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  const loadRequests = useCallback(async () => {
    setRequests(await api<AccessRequest[]>('/api/v1/access-requests'));
  }, []);

  const load = useCallback(async () => {
    setView({ kind: 'loading' });
    try {
      const me = await api<Me>('/api/v1/auth/me');
      setCsrfToken(me.csrfToken);
      await loadRequests();
      setView({ kind: 'ready', me });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setView({ kind: 'signed-out' }); return; }
      setView({ kind: 'error', message: e instanceof ApiError ? e.code : 'بارگذاری درخواست‌ها انجام نشد.' });
    }
  }, [loadRequests]);

  useEffect(() => { void load(); }, [load]);

  const incoming = useMemo(() => view.kind === 'ready' ? requests.filter((r) => r.requesterId !== view.me.user.id) : [], [requests, view]);
  const outgoing = useMemo(() => view.kind === 'ready' ? requests.filter((r) => r.requesterId === view.me.user.id) : [], [requests, view]);
  const pendingIncoming = incoming.filter((r) => r.status === 'pending').length;
  const list = tab === 'incoming' ? incoming : outgoing;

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

  if (view.kind === 'loading') {
    return <div className="app-standalone"><div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری درخواست‌ها…</div></div>;
  }
  if (view.kind === 'signed-out') {
    return <div className="app-standalone"><div className="empty-state"><strong>ابتدا وارد شوید</strong><p>برای دیدن درخواست‌های دسترسی وارد حساب خود شوید.</p><div className="empty-state-action"><a className="btn primary" href="/login">ورود</a></div></div></div>;
  }
  if (view.kind === 'error') {
    return <div className="app-standalone"><div className="notice error">{view.message} <button className="btn small" onClick={() => void load()}>تلاش دوباره</button></div></div>;
  }

  const { me } = view;
  const canDecide = (r: AccessRequest) => r.status === 'pending' && (me.user.role !== 'user' || r.ownerId === me.user.id);

  return (
    <AppShell
      active="access-requests"
      title="درخواست‌های دسترسی"
      description="درخواست‌هایی که برای فایل‌های دیگران ثبت شده، و درخواست‌های شما."
      role={me.user.role}
      userName={`${me.user.firstName} ${me.user.lastName}`.trim()}
      userEmail={me.user.email}
      onSignOut={async () => { await api('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined); setCsrfToken(null); window.location.assign('/login'); }}
    >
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
                <small>
                  {r.permissions.map((p) => PERM_TEXT[p] ?? p).join('، ')} · {when(r.createdAt)}
                </small>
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
            <p>{tab === 'incoming' ? 'وقتی کسی دسترسی بیشتری بخواهد، اینجا نمایش داده می‌شود.' : 'اگر برای فایلی دسترسی بیشتری لازم دارید، از فایل همان درخواست را ثبت کنید.'}</p>
          </div>
        )}
      </div>
    </AppShell>
  );
}
