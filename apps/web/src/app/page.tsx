'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError, json, setCsrfToken } from '@/lib/api';
import { AppShell } from '@/components/app-shell';
import { PasswordInput } from '@/components/password-input';
import { useLocale } from '@/components/locale-provider';
import { translate } from '@/lib/i18n';
import { IssuedPasswordDialog, type IssuedPassword } from '@/components/issued-password-dialog';
import { ChangePasswordDialog } from '@/components/sections/change-password-dialog';
import { FilesSection } from '@/components/sections/files-section';
import { PublicationsSection } from '@/components/sections/publications-section';
import { CategoriesSection } from '@/components/sections/categories-section';
import { SharedSection } from '@/components/sections/shared-section';
import { AccessRequestsSection } from '@/components/sections/access-requests-section';
import { FavoritesSection } from '@/components/sections/favorites-section';
import { TrashSection } from '@/components/sections/trash-section';
import { DocumentsSection } from '@/components/sections/documents-section';
import { UsersSection } from '@/components/sections/users-section';
import { ReportsSection } from '@/components/sections/reports-section';
import { QuarantineSection } from '@/components/sections/quarantine-section';
import { ScanSection } from '@/components/sections/scan-section';
import { AuditSection } from '@/components/sections/audit-section';
import { ProfileSection } from '@/components/sections/profile-section';
import { resolveSection, sectionLabel, type Role, type SectionId } from '@/lib/sections';
import '@/app/login/login.css';

// The one dashboard. Signed out: sign-in. Signed in: the frame and the section chosen by the address bar,
// limited to the sections the role may see. The public library is the only other page, at /library.

type Me = { user: { id: string; role: Role; firstName: string; lastName: string; email: string; orgUnit?: string | null; status: string; quotaBytes: string | null; maxFiles: number | null }; usage: { usedBytes: string; reservedBytes: string; fileCount: number; reservedFiles: number }; csrfToken: string };

const ROLE_NAME: Record<Role, string> = { user: 'کاربر', region_manager: 'مدیر منطقه', super_admin: 'مدیر ارشد' };

export default function Dashboard() {
  const { locale, setLocale } = useLocale();
  const t = (value: string) => translate(value, locale);
  const [me, setMe] = useState<Me | null>(null);
  const [checking, setChecking] = useState(true);
  const [section, setSection] = useState<SectionId>('files');
  const [changingPassword, setChangingPassword] = useState(false);
  const [issued, setIssued] = useState<IssuedPassword | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const result = await api<Me>('/api/v1/auth/me');
        setCsrfToken(result.csrfToken);
        setMe(result);
        setSection(resolveSection(result.user.role, new URLSearchParams(window.location.search).get('section')));
      } catch {
        setMe(null);
      } finally {
        setChecking(false);
      }
    })();
  }, []);

  const login = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      const result = await api<Me>('/api/v1/auth/login', { method: 'POST', body: json({ email, password }) });
      setCsrfToken(result.csrfToken);
      setMe(result);
      setPassword('');
      setSection(resolveSection(result.user.role, new URLSearchParams(window.location.search).get('section')));
    } catch (e) {
      setError(e instanceof ApiError ? 'ایمیل یا گذرواژه نادرست است.' : 'ارتباط با سرور برقرار نشد.');
    } finally {
      setBusy(false);
    }
  };

  const changeLocale = () => {
    const next = locale === 'fa' ? 'en' : 'fa';
    setLocale(next);
    document.documentElement.lang = next;
    document.documentElement.dir = next === 'en' ? 'ltr' : 'rtl';
    try { window.localStorage.setItem('filehub:direction', next === 'en' ? 'ltr' : 'rtl'); } catch { /* Session locale still changes. */ }
  };

  const signOut = async () => {
    await api('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined);
    setCsrfToken(null);
    setMe(null);
  };

  if (checking) return <div className="app-standalone"><div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> {t('در حال بررسی نشست کاربری…')}</div></div>;

  if (!me) {
    return (
      <main className="app-standalone">
        <form className="login-form" onSubmit={login} style={{ width: 'min(400px, 100%)' }}>
          <button type="button" className="login-locale" aria-label={locale === 'fa' ? 'Change language' : 'تغییر زبان'} onClick={changeLocale}>{locale === 'fa' ? 'EN' : 'FA'}</button>
          <h1>{t('ورود به حساب کاربری')}</h1>
          <p className="login-sub">{t('برای دسترسی به فضای امن فایل‌های سازمانی وارد شوید.')}</p>
          {error && <div className="login-error" role="alert">{t(error)}</div>}
          <label className="login-field">{t('ایمیل سازمانی')}
            <input className="login-input" type="email" autoComplete="username" dir="ltr" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="login-field">{t('گذرواژه')}
            <PasswordInput className="login-input" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <button className="login-submit" disabled={busy}>{busy ? t('در حال ورود…') : t('ورود امن')}</button>
          <a className="login-link" href="/forgot-password">{t('گذرواژه را فراموش کرده‌اید؟')}</a>
          <a className="login-link" href="/library">{t('کتابخانه‌ی عمومی')}</a>
        </form>
      </main>
    );
  }

  const role = me.user.role;
  const actorId = me.user.id;
  const userName = `${me.user.firstName} ${me.user.lastName}`.trim();

  return (
    <>
      <AppShell
        active={section}
        title={sectionLabel(section)}
        role={role}
        userName={userName}
        userEmail={me.user.email}
        onSignOut={() => void signOut()}
        onChangePassword={() => setChangingPassword(true)}
      >
        {section === 'files' && <FilesSection />}
        {section === 'publications' && <PublicationsSection role={role} userId={actorId} />}
        {section === 'library-categories' && role === 'super_admin' && <CategoriesSection />}
        {section === 'favorites' && <FavoritesSection />}
        {section === 'trash' && <TrashSection />}
        {section === 'shared' && <SharedSection />}
        {section === 'access-requests' && <AccessRequestsSection role={role} userId={actorId} />}
        {section === 'documents' && <DocumentsSection role={role} userId={actorId} />}
        {section === 'users' && role !== 'user' && <UsersSection actor={{ id: actorId, role }} />}
        {section === 'reports' && role !== 'user' && <ReportsSection />}
        {section === 'quarantine' && role !== 'user' && <QuarantineSection />}
        {section === 'scan' && <ScanSection />}
        {section === 'audit' && role !== 'user' && <AuditSection />}
        {section === 'profile' && <ProfileSection me={me} />}
        <p className="muted" style={{ marginTop: 18 }}>نقش شما: {ROLE_NAME[role]}</p>
      </AppShell>
      {changingPassword && (
        <ChangePasswordDialog
          onClose={() => setChangingPassword(false)}
          onChanged={() => setIssued({ title: 'گذرواژه با موفقیت تغییر کرد', rows: [] })}
        />
      )}
      {issued && <div className="notice success" role="status" style={{ position: 'fixed', bottom: 16, insetInlineEnd: 16, zIndex: 70 }}>{issued.title} <button className="btn small" onClick={() => setIssued(null)}>بستن</button></div>}
    </>
  );
}
