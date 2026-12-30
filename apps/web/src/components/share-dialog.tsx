'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '@/lib/api';
import { JalaliDatePicker } from '@/components/jalali-date-picker';
import './share-dialog.css';

// Sharing for a file or a folder: grant or revoke access for people, and create or revoke a public link.
// Same endpoints as the main screen.
type Target = { id: string; firstName: string; lastName: string; email: string; kind?: 'user' | 'group' };
type Share = { id: string; principalId: string; principalType?: 'user' | 'group'; permissions: string[]; expiresAt: number | null; createdAt: number };
type PublicLink = { id: string; expiresAt: number; revokedAt: number | null; createdAt: number; passwordProtected: boolean };

const FILE_PERMS = ['VIEW', 'DOWNLOAD', 'EDIT_METADATA', 'DELETE', 'MANAGE_VERSIONS'];
const FOLDER_PERMS = ['VIEW', 'DOWNLOAD', 'UPLOAD', 'EDIT_METADATA', 'DELETE', 'MANAGE_VERSIONS'];
const PERM_TEXT: Record<string, string> = {
  VIEW: 'مشاهده',
  DOWNLOAD: 'دریافت',
  UPLOAD: 'بارگذاری',
  EDIT_METADATA: 'ویرایش اطلاعات',
  DELETE: 'حذف',
  MANAGE_VERSIONS: 'مدیریت نسخه‌ها',
};
const dayTime = (ms: number) => new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms));

export type ShareTarget = { kind: 'file'; id: string; name: string } | { kind: 'folder'; id: string; name: string };

export function ShareDialog({ target, onClose }: { target: ShareTarget; onClose: () => void }) {
  const isFolder = target.kind === 'folder';
  const perms = isFolder ? FOLDER_PERMS : FILE_PERMS;
  const sharesPath = isFolder ? `/api/v1/folders/${target.id}/shares` : `/api/v1/files/${target.id}/shares`;

  const [people, setPeople] = useState<Target[]>([]);
  const [shares, setShares] = useState<Share[]>([]);
  const [links, setLinks] = useState<PublicLink[]>([]);
  const [targetId, setTargetId] = useState('');
  const [selected, setSelected] = useState<string[]>(['VIEW', 'DOWNLOAD']);
  const [expiry, setExpiry] = useState('');
  const [linkExpiry, setLinkExpiry] = useState('');
  const [linkPassword, setLinkPassword] = useState('');
  const [createdUrl, setCreatedUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = async () => {
    const [t, s] = await Promise.all([api<Target[]>('/api/v1/share-targets'), api<Share[]>(sharesPath)]);
    setPeople(t);
    setShares(s);
    setTargetId((cur) => cur || t[0]?.id || '');
    if (!isFolder) setLinks(await api<PublicLink[]>(`/api/v1/files/${target.id}/public-links`));
  };

  useEffect(() => {
    void load().catch((e) => setError(e instanceof ApiError ? e.code : 'بارگذاری اشتراک‌ها انجام نشد.'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.id]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);

  const toggle = (p: string) => setSelected((s) => (s.includes(p) ? s.filter((x) => x !== p) : [...s, p]));

  const grant = async (e: FormEvent) => {
    e.preventDefault();
    if (!targetId || !selected.length) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await api(sharesPath, { method: 'POST', body: JSON.stringify({ targetUserId: targetId, permissions: selected, expiresAt: expiry ? new Date(expiry).getTime() : null }) });
      setShares(await api<Share[]>(sharesPath));
      setNotice('دسترسی ثبت شد.');
    } catch (err) {
      setError(err instanceof ApiError ? err.code : 'ثبت دسترسی انجام نشد.');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (share: Share) => {
    if (!window.confirm('این دسترسی لغو شود؟')) return;
    setBusy(true); setError('');
    try {
      await api(`/api/v1/shares/${share.id}`, { method: 'DELETE' });
      setShares(await api<Share[]>(sharesPath));
    } catch (err) {
      setError(err instanceof ApiError ? err.code : 'لغو دسترسی انجام نشد.');
    } finally {
      setBusy(false);
    }
  };

  const createLink = async (e: FormEvent) => {
    e.preventDefault();
    if (isFolder) return;
    const expiresAt = linkExpiry ? new Date(linkExpiry).getTime() : Date.now() + 7 * 86_400_000;
    setBusy(true); setError(''); setNotice('');
    try {
      const created = await api<{ id: string; token: string }>(`/api/v1/files/${target.id}/public-links`, {
        method: 'POST',
        body: JSON.stringify({ expiresAt, password: linkPassword }),
      });
      setCreatedUrl(`${window.location.origin}/public-share/${created.token}`);
      setLinkPassword('');
      setLinks(await api<PublicLink[]>(`/api/v1/files/${target.id}/public-links`));
    } catch (err) {
      setError(err instanceof ApiError ? err.code : 'ساخت لینک عمومی انجام نشد.');
    } finally {
      setBusy(false);
    }
  };

  const revokeLink = async (link: PublicLink) => {
    if (!window.confirm('این لینک عمومی غیرفعال شود؟')) return;
    setBusy(true); setError('');
    try {
      await api(`/api/v1/public-links/${link.id}`, { method: 'DELETE' });
      setLinks(await api<PublicLink[]>(`/api/v1/files/${target.id}/public-links`));
    } catch (err) {
      setError(err instanceof ApiError ? err.code : 'لغو لینک انجام نشد.');
    } finally {
      setBusy(false);
    }
  };

  const personName = (s: Share) => {
    const p = people.find((x) => x.id === s.principalId);
    return p ? `${p.firstName} ${p.lastName}`.trim() : (s.principalType === 'group' ? 'گروه' : 'کاربر');
  };

  const activeLinks = links.filter((l) => l.revokedAt === null);

  return (
    <div className="sd-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sd-dialog" role="dialog" aria-modal="true" aria-labelledby="sd-title">
        <header className="sd-head">
          <div>
            <h2 id="sd-title">{isFolder ? 'دسترسی پوشه' : 'اشتراک‌گذاری فایل'}</h2>
            <p>{target.name}</p>
          </div>
          <button className="sd-close" onClick={onClose} aria-label="بستن">✕</button>
        </header>

        {error && <div className="notice error">{error}</div>}
        {notice && <div className="notice success">{notice}</div>}

        <section className="sd-section">
          <h3>افراد و گروه‌ها</h3>
          <form className="sd-form" onSubmit={grant}>
            <select className="sd-input" value={targetId} onChange={(e) => setTargetId(e.target.value)} required aria-label="گیرنده">
              <option value="">انتخاب کاربر</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.kind === 'group' ? 'گروه: ' : ''}{p.firstName} {p.lastName} — {p.email}</option>)}
            </select>
            <div className="sd-expiry-fields"><JalaliDatePicker value={expiry.slice(0,10)} className="sd-input" placeholder="تاریخ انقضا (اختیاری)" onChange={(date) => setExpiry(date ? `${date}T${expiry.slice(11,16) || '23:59'}` : '')} /><input className="sd-input" type="time" value={expiry.slice(11,16)} disabled={!expiry.slice(0,10)} onChange={(e) => setExpiry(`${expiry.slice(0,10)}T${e.target.value}`)} aria-label="ساعت انقضا" /></div>
            <div className="sd-perms" role="group" aria-label="مجوزها">
              {perms.map((p) => (
                <label key={p} className={selected.includes(p) ? 'sd-perm is-on' : 'sd-perm'}>
                  <input type="checkbox" checked={selected.includes(p)} onChange={() => toggle(p)} />
                  {PERM_TEXT[p] ?? p}
                </label>
              ))}
            </div>
            <button className="btn primary" disabled={busy || !targetId || !selected.length}>ثبت دسترسی</button>
          </form>

          {shares.length === 0 && <div className="sd-empty">هنوز دسترسی فعالی ثبت نشده است.</div>}
          <ul className="sd-list">
            {shares.map((s) => (
              <li key={s.id} className="sd-row">
                <div className="sd-row-body">
                  <strong>{personName(s)}</strong>
                  <small>{s.permissions.map((p) => PERM_TEXT[p] ?? p).join('، ')}{s.expiresAt ? ` · تا ${dayTime(s.expiresAt)}` : ''}</small>
                </div>
                <button className="btn small danger" disabled={busy} onClick={() => void revoke(s)}>لغو</button>
              </li>
            ))}
          </ul>
        </section>

        {!isFolder && (
          <section className="sd-section">
            <h3>لینک عمومی امن</h3>
            <form className="sd-form" onSubmit={createLink}>
              <div className="sd-expiry-fields"><JalaliDatePicker value={linkExpiry.slice(0,10)} className="sd-input" placeholder="تاریخ انقضای لینک" onChange={(date) => setLinkExpiry(date ? `${date}T${linkExpiry.slice(11,16) || '23:59'}` : '')} /><input className="sd-input" type="time" value={linkExpiry.slice(11,16)} disabled={!linkExpiry.slice(0,10)} onChange={(e) => setLinkExpiry(`${linkExpiry.slice(0,10)}T${e.target.value}`)} aria-label="ساعت انقضای لینک" /></div>
              <input className="sd-input" type="password" minLength={10} maxLength={128} placeholder="رمز لینک (اختیاری، حداقل ۱۰ نویسه)" value={linkPassword} onChange={(e) => setLinkPassword(e.target.value)} />
              <button className="btn primary" disabled={busy}>ساخت لینک</button>
            </form>

            {createdUrl && (
              <div className="sd-created">
                <span>این لینک فقط یک بار نمایش داده می‌شود.</span>
                <code dir="ltr">{createdUrl}</code>
                <button className="btn small" onClick={() => void navigator.clipboard.writeText(createdUrl)}>کپی لینک</button>
              </div>
            )}

            <ul className="sd-list">
              {activeLinks.map((l) => (
                <li key={l.id} className="sd-row">
                  <div className="sd-row-body">
                    <strong>{l.passwordProtected ? 'محافظت‌شده با رمز' : 'بدون رمز'}</strong>
                    <small>انقضا: {dayTime(l.expiresAt)}</small>
                  </div>
                  <button className="btn small danger" disabled={busy} onClick={() => void revokeLink(l)}>غیرفعال‌سازی</button>
                </li>
              ))}
            </ul>
            {activeLinks.length === 0 && <div className="sd-empty">لینک عمومی فعالی وجود ندارد.</div>}
          </section>
        )}
      </div>
    </div>
  );
}
