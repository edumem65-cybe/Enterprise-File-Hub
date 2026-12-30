'use client';
import { translate } from '@/lib/i18n';
import { useLocale } from '@/components/locale-provider';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, json } from '@/lib/api';
import type { IssuedPassword } from '@/components/issued-password-dialog';
import { PasswordInput } from '@/components/password-input';
import { Dialog } from '@/components/ui-primitives';
import { Icon } from '@/components/icons';

// Full user administration. The server decides what each role may see and change (region scope, self-protection);
// this screen only offers the actions that the server accepts for the current role.

export type Actor = { id: string; role: string };
type Usage = { usedBytes: string; reservedBytes: string; fileCount: number; reservedFiles: number };
export type AdminUser = {
  id: string; role: string; managedBy: string | null; status: string; email: string; firstName: string; customRoleId?: string | null; customRoleName?: string | null; lastName: string;
  orgUnit?: string | null; quotaBytes: string | null; maxFiles: number | null; mustChangePassword: boolean; locked: boolean; usage: Usage;
};
type OrgUnit = { id: string; name: string; parentId?: string | null };
type OrgGroup = { id: string; name: string; orgUnit: string; memberIds: string[] };
type UserSession = { id: string; createdAt: number; lastSeenAt: number; expiresAt: number; revokedAt: number | null; ipAddress?: string | null; userAgent?: string | null; deviceLabel?: string | null };
type CustomRole = { id: string; name: string; orgUnitId: string; baseRole: 'region_manager' | 'user'; permissions: string[]; denyPermissions?: string[] };
type Profile = { name: string; quotaBytes: string; maxFiles: number };

const roleNames: Record<string, string> = { super_admin: 'مدیر ارشد', region_manager: 'مدیر منطقه', user: 'کاربر' };
const GB = 1024 ** 3;
const fa = (n: number | string, locale: 'fa' | 'en' = 'fa') => new Intl.NumberFormat(locale === 'fa' ? 'fa-IR' : 'en-US').format(Number(n));
const bytes = (n: number | string | null | undefined, locale: 'fa' | 'en' = 'fa') => {
  if (n === null || n === undefined) return locale === 'fa' ? 'بدون محدودیت' : 'Unlimited';
  const value = Number(n);
  if (value < 1024) return `${fa(value, locale)} ${locale === 'fa' ? 'بایت' : 'bytes'}`;
  const units = locale === 'fa' ? ['کیلوبایت', 'مگابایت', 'گیگابایت', 'ترابایت'] : ['KB', 'MB', 'GB', 'TB'];
  let size = value / 1024, i = 0;
  while (size >= 1024 && i < units.length - 1) { size /= 1024; i++; }
  return `${new Intl.NumberFormat(locale === 'fa' ? 'fa-IR' : 'en-US', { maximumFractionDigits: 1 }).format(size)} ${units[i]}`;
};
const msg = (e: unknown) => (e instanceof ApiError ? e.code : e instanceof Error ? e.message : 'خطای نامشخص');

// Roles this actor may create (the server enforces the same rule).
function creatableRoles(actorRole: string): string[] {
  if (actorRole === 'super_admin') return ['super_admin', 'region_manager', 'user'];
  if (actorRole === 'region_manager') return ['user'];
  return [];
}

export function UsersAdmin({ actor, onIssued }: { actor: Actor; onIssued: (data: IssuedPassword) => void }) {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [orgUnits, setOrgUnits] = useState<OrgUnit[]>([]);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [groups, setGroups] = useState<OrgGroup[]>([]);
  const [customRoles, setCustomRoles] = useState<CustomRole[]>([]);
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [orgUnitFilter, setOrgUnitFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ text: string; kind: 'error' | 'success' } | null>(null);
  const [dialog, setDialog] = useState<null | 'create' | 'import' | 'limits' | 'org' | 'profiles' | 'transfer' | 'groups' | 'sessions' | 'custom-roles'>(null);
  const [target, setTarget] = useState<AdminUser | null>(null);
  const [busy, setBusy] = useState(false);
  const { locale } = useLocale();
  const t = (value: string) => translate(value, locale);
  const isSuper = actor.role === 'super_admin';
  const canCreate = creatableRoles(actor.role).length > 0;

  const say = (text: string, kind: 'error' | 'success' = 'success') => setNotice({ text: t(text), kind });

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [u, o] = await Promise.all([api<AdminUser[]>('/api/v1/users?limit=100'), api<OrgUnit[]>('/api/v1/org-units')]);
      setUsers(u); setOrgUnits(o);
      if (actor.role !== 'user') { setGroups(await api<OrgGroup[]>('/api/v1/groups')); setCustomRoles(await api<CustomRole[]>('/api/v1/custom-roles')); }
      if (isSuper) setProfiles(await api<Profile[]>('/api/v1/quota-profiles'));
    } catch (e) { say(msg(e), 'error'); }
    finally { setLoading(false); }
  }, [isSuper]);

  useEffect(() => { void reload(); }, [reload]);

  const visible = useMemo(() => users.filter((u) => {
    const text = `${u.firstName} ${u.lastName} ${u.email}`.toLowerCase();
    if (query.trim() && !text.includes(query.trim().toLowerCase())) return false;
    if (roleFilter !== 'all' && u.role !== roleFilter) return false;
    if (statusFilter === 'active' && u.status !== 'active') return false;
    if (statusFilter === 'disabled' && u.status === 'active') return false;
    if (statusFilter === 'locked' && !u.locked) return false;
    if (statusFilter === 'password' && !u.mustChangePassword) return false;
    if (orgUnitFilter !== 'all' && (u.orgUnit ?? '') !== orgUnitFilter) return false;
    return true;
  }), [users, query, roleFilter, statusFilter, orgUnitFilter]);
  const hasUserFilters = Boolean(query || roleFilter !== 'all' || statusFilter !== 'all' || orgUnitFilter !== 'all');
  const clearUserFilters = () => { setQuery(''); setRoleFilter('all'); setStatusFilter('all'); setOrgUnitFilter('all'); };

  const act = async (work: () => Promise<unknown>, success: string) => {
    setBusy(true); setNotice(null);
    try { await work(); say(success); await reload(); }
    catch (e) { say(msg(e), 'error'); }
    finally { setBusy(false); }
  };

  const toggleStatus = (u: AdminUser) => {
    const verb = u.status === 'active' ? 'disable' : 'enable';
    if (verb === 'disable' && !window.confirm(`حساب «${u.firstName} ${u.lastName}» غیرفعال شود؟ همه‌ی نشست‌های فعال او پایان می‌یابد.`)) return;
    void act(() => api(`/api/v1/users/${u.id}/${verb}`, { method: 'POST', body: '{}' }), verb === 'disable' ? 'حساب غیرفعال شد' : 'حساب فعال شد');
  };

  const resetPassword = (u: AdminUser) => {
    if (!window.confirm(`گذرواژه ${u.email} بازنشانی شود؟ کاربر از همه‌ی دستگاه‌ها خارج می‌شود.`)) return;
    void (async () => {
      setBusy(true); setNotice(null);
      try {
        const r = await api<{ temporaryPassword: string }>(`/api/v1/users/${u.id}/reset-password`, { method: 'POST', body: '{}' });
        onIssued({ title: 'گذرواژه موقت جدید', rows: [{ label: u.email, password: r.temporaryPassword }] });
        await reload();
      } catch (e) { say(msg(e), 'error'); }
      finally { setBusy(false); }
    })();
  };

  const canManage = (u: AdminUser) => u.id !== actor.id && (isSuper ? true : u.role === 'user' && u.managedBy === actor.id);
  const activeUsers = users.filter((u) => u.status === 'active').length;
  const managerUsers = users.filter((u) => u.role === 'super_admin' || u.role === 'region_manager').length;
  const totalFiles = users.reduce((sum, u) => sum + Number(u.usage.fileCount || 0), 0);
  const activePercent = users.length ? Math.round((activeUsers / users.length) * 100) : 0;

  return (
    <section className="panel users-admin">
      <div className="panel-head">
        <div>
          <h3>{t("مدیریت کاربران")}</h3>
          <div className="muted">{t(isSuper ? 'کاربران قابل مشاهده در سازمان' : 'کاربران زیرمجموعه‌ی شما')} · {fa(visible.length, locale)} {t('مورد')}</div>
        </div>
        <div className="toolbar">
          <input className="input search" type="search" aria-label={t("جست‌وجوی نام یا ایمیل")} placeholder={t("جست‌وجوی نام یا ایمیل…")} value={query} onChange={(e) => setQuery(e.target.value)} />
          <select className="input" style={{ width: 'auto' }} value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} aria-label={t("فیلتر نقش")}>
            <option value="all">{t("همه‌ی نقش‌ها")}</option>
            {Object.entries(roleNames).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <select className="input" style={{ width: 'auto' }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label={t("فیلتر وضعیت")}>
            <option value="all">{t("همه‌ی وضعیت‌ها")}</option>
            <option value="active">{t("فعال")}</option>
            <option value="disabled">{t("غیرفعال")}</option>
            <option value="locked">{t("حساب‌های قفل‌شده")}</option>
            <option value="password">{t("نیازمند تغییر گذرواژه")}</option>
          </select>
          <select className="input" style={{ width: 'auto' }} value={orgUnitFilter} onChange={(e) => setOrgUnitFilter(e.target.value)} aria-label={t("فیلتر واحد سازمانی")}>
            <option value="all">{t("همه‌ی واحدها")}</option>
            {orgUnits.map((unit) => <option key={unit.id} value={unit.name}>{unit.name}</option>)}
          </select>
          {isSuper && <button className="btn" onClick={() => setDialog('profiles')}><Icon name="reports" size={16} />{t("قالب‌های سهمیه")}</button>}
          {isSuper && <button className="btn" onClick={() => setDialog('org')}><Icon name="categories" size={16} />{t("واحد سازمانی جدید")}</button>}
          {actor.role !== 'user' && <button className="btn" onClick={() => setDialog('groups')}><Icon name="users" size={16} />{t("گروه‌های سازمانی")}</button>}
          {actor.role !== 'user' && <button className="btn" onClick={() => setDialog('custom-roles')}><Icon name="key" size={16} />{t("نقش‌ها و مجوزهای سفارشی")}</button>}
          {canCreate && <button className="btn" onClick={() => setDialog('import')}><Icon name="upload" size={16} />{t("ورود از CSV")}</button>}
          {hasUserFilters && <button className="btn" onClick={clearUserFilters}><Icon name="edit" size={15} />{t("پاک‌کردن فیلترها")}</button>}
          {canCreate && <button className="btn primary" onClick={() => setDialog('create')}><Icon name="plus" size={16} />{t("کاربر جدید")}</button>}
        </div>
      </div>

      {notice && <div className={`notice ${notice.kind === 'error' ? 'error' : 'success'}`} style={{ margin: 16 }}>{t(notice.text)}</div>}

      <div className="users-summary" aria-label="خلاصه کاربران">
        <article className="users-stat"><span>کل اعضای سازمان</span><strong>{fa(users.length, locale)}</strong><small>از میان کاربران بارگذاری‌شده</small></article>
        <article className="users-stat"><span>حساب‌های فعال</span><strong>{fa(activeUsers, locale)}</strong><small>{fa(activePercent, locale)}٪ از کل اعضا</small><i className="users-stat-ring" style={{ background: `conic-gradient(var(--up-primary) ${activePercent}%, var(--up-surface-muted) 0)` }} /></article>
        <article className="users-stat"><span>مدیران و سرپرستان</span><strong>{fa(managerUsers, locale)}</strong><small>مدیر ارشد و مدیر منطقه</small></article>
        <article className="users-stat"><span>فایل‌های ثبت‌شده</span><strong>{fa(totalFiles, locale)}</strong><small>مجموع فایل‌های کاربران قابل مشاهده</small></article>
      </div>

      <section className="users-insights" aria-label="نمای تحلیلی کاربران">
        <div className="users-insights-head"><div><h4>ترکیب اعضای سازمان</h4><p>نمای سریع نقش‌ها و وضعیت حساب‌ها</p></div><span className="users-insights-total">{fa(users.length, locale)} عضو</span></div>
        <div className="users-role-bars">
          {Object.entries(roleNames).map(([role, label]) => {
            const count = users.filter((u) => u.role === role).length;
            const pct = users.length ? Math.round((count / users.length) * 100) : 0;
            return <div className={`users-role-bar role-${role}`} key={role}><div><span>{t(label)}</span><strong>{fa(count, locale)}</strong></div><div className="users-role-track"><span style={{ width: `${pct}%` }} /></div></div>;
          })}
        </div>
      </section>

      <section className="users-hierarchy-section" style={{ padding: '14px 16px', borderBottom: '1px solid var(--line)' }}>
        <h4 style={{ margin: '0 0 12px', fontSize: 13 }}>{t("نمودار سلسله‌مراتب سازمانی")}</h4>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 12 }}>
          {users.filter((u) => u.role !== 'user' && (isSuper || u.id === actor.id)).map((manager) => (
            <div key={manager.id} style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 12, background: 'var(--surface)' }}>
              <div style={{ fontWeight: 700 }}>{manager.firstName} {manager.lastName}</div>
              <div className="muted">{t(roleNames[manager.role] ?? manager.role)} · {manager.orgUnit ?? '—'}</div>
              <div style={{ borderInlineStart: '2px solid var(--line)', margin: '10px 0 0 8px', paddingInlineStart: 12 }}>
                {users.filter((u) => u.managedBy === manager.id).map((child) => (
                  <div key={child.id} style={{ padding: '7px 0', borderBottom: '1px solid var(--line)' }}>
                    <div>{child.firstName} {child.lastName}</div><div className="muted">{t(roleNames[child.role] ?? child.role)} · {child.email}</div>
                  </div>
                ))}
                {!users.some((u) => u.managedBy === manager.id) && <div className="muted">{t("زیرمجموعه‌ای ثبت نشده است.")}</div>}
              </div>
            </div>
          ))}
        </div>
      </section>

      <div className="users-table-wrap">
        <table className="users-table">
          <thead><tr><th>{t("کاربر")}</th><th>{t("نقش")}</th><th>{t("مدیر مستقیم")}</th><th>{t("واحد")}</th><th>{t("مصرف و سهمیه")}</th><th>{t("فایل‌ها")}</th><th>{t("وضعیت")}</th><th>{t("عملیات")}</th></tr></thead>
          <tbody>
            {visible.map((u) => {
              const quota = u.quotaBytes === null ? null : Number(u.quotaBytes);
              const used = Number(u.usage.usedBytes) + Number(u.usage.reservedBytes);
              const pct = quota ? Math.min(100, Math.round((used / quota) * 100)) : 0;
              const manage = canManage(u);
              return (
                <tr key={u.id}>
                  <td data-label="کاربر"><div className="users-person"><span className="users-avatar">{u.firstName.trim().slice(0, 1) || '•'}</span><span className="users-name"><strong>{u.firstName} {u.lastName}{u.id === actor.id && <span className="muted"> {t("(شما)")}</span>}</strong><small dir="ltr">{u.email}</small></span></div></td>
                  <td data-label="نقش"><span className={`users-role role-${u.role}`}>{t(roleNames[u.role] ?? u.role)}</span>{u.customRoleName && <div className="muted">{u.customRoleName}</div>}</td>
                  <td data-label="مدیر مستقیم">{users.find((manager) => manager.id === u.managedBy)?.firstName ?? '—'} {users.find((manager) => manager.id === u.managedBy)?.lastName ?? ''}</td>
                  <td data-label="واحد سازمانی">{u.orgUnit ?? '—'}</td>
                  <td data-label="مصرف و سهمیه" style={{ minWidth: 190 }}>
                    <div className={`bar ${pct >= 90 ? 'bar-full' : ''}`}>
                      <div className="progress" style={{ marginTop: 0 }}><span style={{ width: `${pct}%` }} /></div>
                    </div>
                    <div className="muted">{bytes(used, locale)} از {bytes(quota, locale)}</div>
                  </td>
                  <td data-label="فایل‌ها">{fa(u.usage.fileCount, locale)} از {u.maxFiles === null ? '∞' : fa(u.maxFiles, locale)}</td>
                  <td data-label="وضعیت">
                    {u.status === 'active' ? <span className="users-state is-on">{t("فعال")}</span> : <span className="users-state">{t("غیرفعال")}</span>}
                    {u.mustChangePassword && <div className="muted">{t("نیاز به تغییر رمز")}</div>}
                    {u.locked && <div className="muted" style={{ color: 'var(--red)' }}>{t("قفل موقت")}</div>}
                  </td>
                  <td data-label="عملیات">
                    {manage ? (
                      <div className="actions">
                        {u.role !== 'super_admin' && <button className="btn small user-action user-action-limits" disabled={busy} title={t("سهمیه")} onClick={() => { setTarget(u); setDialog('limits'); }}><Icon name="reports" size={15} />{t("سهمیه")}</button>}
                        <button className={`btn small user-action user-action-status ${u.status === 'active' ? 'is-disable' : 'is-enable'}`} disabled={busy} onClick={() => toggleStatus(u)}><Icon name={u.status === 'active' ? 'logout' : 'users'} size={15} />{u.status === 'active' ? 'غیرفعال‌سازی' : 'فعال‌سازی'}</button>
                        <button className="btn small user-action user-action-password" disabled={busy} onClick={() => resetPassword(u)}><Icon name="key" size={15} />{t("بازنشانی رمز")}</button>
                        {isSuper && u.role !== 'super_admin' && <button className="btn small user-action user-action-transfer" disabled={busy} onClick={() => { setTarget(u); setDialog('transfer'); }}><Icon name="shared" size={15} />{t("انتقال به مدیر دیگر")}</button>}
                        <button className="btn small user-action user-action-revoke" disabled={busy} onClick={() => { if (window.confirm('تمام نشست‌های فعال این کاربر خاتمه یابد؟')) void act(() => api(`/api/v1/users/${u.id}/revoke-sessions`, { method: 'POST', body: '{}' }), 'همه نشست‌های کاربر خاتمه یافت'); }}><Icon name="logout" size={15} />{t("خروج از همه دستگاه‌ها")}</button>
                        <button className="btn small user-action user-action-sessions" disabled={busy} onClick={() => { setTarget(u); setDialog('sessions'); }}><Icon name="profile" size={15} />{t("مدیریت نشست‌ها")}</button>
                      </div>
                    ) : <span className="muted">{t("فقط مشاهده")}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!loading && !visible.length && <div className="empty">{t("کاربری با این مشخصات پیدا نشد.")}</div>}
        {loading && <div className="empty">{t("در حال بارگذاری…")}</div>}
      </div>

      {dialog === 'create' && <CreateUserDialog actor={actor} orgUnits={orgUnits} profiles={profiles} managers={users.filter((u) => u.role === 'super_admin' || u.role === 'region_manager')} onClose={() => setDialog(null)} onDone={(issued) => { setDialog(null); onIssued(issued); void reload(); }} />}
      {dialog === 'import' && <ImportDialog onClose={() => setDialog(null)} onDone={(issued) => { setDialog(null); if (issued) onIssued(issued); void reload(); }} />}
      {dialog === 'limits' && target && <LimitsDialog user={target} onClose={() => { setDialog(null); setTarget(null); }} onDone={() => { setDialog(null); setTarget(null); say('سهمیه به‌روز شد'); void reload(); }} />}
      {dialog === 'transfer' && target && <TransferManagerDialog user={target} managers={users.filter((u) => u.status === 'active' && (u.role === 'super_admin' || (target.role === 'user' && u.role === 'region_manager')))} onClose={() => { setDialog(null); setTarget(null); }} onDone={async (managerId) => {
        setBusy(true); setNotice(null);
        try { await api(`/api/v1/users/${target.id}/manager`, { method: 'POST', body: json({ managerId }) }); say('مدیر مستقیم کاربر تغییر کرد'); await reload(); setDialog(null); setTarget(null); }
        catch (e) { say(msg(e), 'error'); throw e; }
        finally { setBusy(false); }
      }} />}
      {dialog === 'org' && <OrgDialog orgUnits={orgUnits} onClose={() => setDialog(null)} onDone={() => { setDialog(null); say('واحد سازمانی ساخته شد'); void reload(); }} />}
      {dialog === 'groups' && <GroupsDialog groups={groups} users={users.filter((u) => canManage(u))} onClose={() => setDialog(null)} onDone={() => { setDialog(null); say('گروه سازمانی به‌روز شد'); void reload(); }} />}
      {dialog === 'sessions' && target && <SessionsDialog user={target} onClose={() => { setDialog(null); setTarget(null); }} onDone={() => { say('نشست کاربر خاتمه یافت'); void reload(); }} />}
      {dialog === 'custom-roles' && <CustomRolesDialog users={users.filter((u) => canManage(u) && u.role !== 'super_admin')} roles={customRoles} allowManagerRole={actor.role === 'super_admin'} onClose={() => setDialog(null)} onDone={() => { setDialog(null); say('نقش و مجوزها به‌روز شد'); void reload(); }} />}
      {dialog === 'profiles' && <ProfilesDialog profiles={profiles} onClose={() => setDialog(null)} onDone={() => { setDialog(null); say('قالب سهمیه ذخیره شد'); void reload(); }} />}
    </section>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <Dialog title={title} onClose={onClose}>
        <div className="modal-body">{children}</div>
      </Dialog>
    </div>
  );
}

function CreateUserDialog({ actor, orgUnits, profiles, managers, onClose, onDone }: { actor: Actor; orgUnits: OrgUnit[]; profiles: Profile[]; managers: AdminUser[]; onClose: () => void; onDone: (i: IssuedPassword) => void }) {
  const { locale } = useLocale();
  const t = (value: string) => translate(value, locale);
  const roles = creatableRoles(actor.role);
  const [form, setForm] = useState({ first_name: '', last_name: '', email: '', phone: '', employee_code: '', job_title: '', role: 'user', parent_id: actor.id, org_unit: orgUnits[0]?.id ?? '', quota_profile: '', quota_gb: '5', max_files: '1000' });
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError(''); setWorking(true);
    try {
      const body: Record<string, string> = { ...form };
      if (form.role === 'super_admin') delete body.parent_id; else if (actor.role === 'super_admin') body.parentId = form.parent_id;
      delete body.parent_id;
      if (form.quota_profile) { delete body.quota_gb; delete body.max_files; } else { delete body.quota_profile; }
      const r = await api<{ userId: string; temporaryPassword: string }>('/api/v1/users', { method: 'POST', body: json(body) });
      onDone({ title: 'کاربر ایجاد شد', rows: [{ label: form.email, password: r.temporaryPassword }] });
    } catch (err) {
      const detail = err instanceof ApiError ? (err.details.errors ?? []).map((x) => x.field).join("، ") : "";
      setError(`${msg(err)}${detail ? ` (فیلدها: ${detail})` : ''}`);
    } finally { setWorking(false); }
  };

  return (
    <Modal title={t("ایجاد کاربر جدید")} onClose={onClose}>
      <form onSubmit={submit}>
        {error && <div className="notice error">{t(error)}</div>}
        <div className="form-grid">
          <label className="field">{t("نام")}<input className="input" required value={form.first_name} onChange={set('first_name')} /></label>
          <label className="field">{t("نام خانوادگی")}<input className="input" required value={form.last_name} onChange={set('last_name')} /></label>
          <label className="field">{t("ایمیل")}<input className="input" required type="email" dir="ltr" value={form.email} onChange={set('email')} /></label>
          <label className="field">{t("موبایل (اختیاری)")}<input className="input" dir="ltr" value={form.phone} onChange={set('phone')} /></label>
          <label className="field">{t("نقش")}<select className="input" value={form.role} onChange={set('role')}>{roles.map((r) => <option key={r} value={r}>{roleNames[r]}</option>)}</select></label>
          {actor.role === 'super_admin' && form.role !== 'super_admin' && <label className="field">{t("مدیر مستقیم")}<select className="input" required value={form.parent_id} onChange={set('parent_id')}><option value="">{t("انتخاب مدیر")}</option>{managers.map((m) => <option key={m.id} value={m.id}>{m.firstName} {m.lastName} — {roleNames[m.role]}</option>)}</select></label>}
          <label className="field">{t("واحد سازمانی")}<select className="input" required value={form.org_unit} onChange={set('org_unit')}>{orgUnits.map((o) => <option key={o.id} value={o.id}>{o.parentId ? '↳ ' : ''}{o.name}</option>)}</select></label>
          <label className="field">{t("کد پرسنلی (اختیاری)")}<input className="input" dir="ltr" value={form.employee_code} onChange={set('employee_code')} /></label>
          <label className="field">{t("عنوان شغلی (اختیاری)")}<input className="input" value={form.job_title} onChange={set('job_title')} /></label>
          {form.role !== 'super_admin' && <label className="field" style={{ gridColumn: '1 / -1' }}>قالب سهمیه
            <select className="input" value={form.quota_profile} onChange={set('quota_profile')}>
              <option value="">{t("سهمیه‌ی دستی")}</option>
              {profiles.map((p) => <option key={p.name} value={p.name}>{p.name} ({bytes(p.quotaBytes, locale)}، {fa(p.maxFiles, locale)} فایل)</option>)}
            </select>
          </label>}
          {form.role !== 'super_admin' && !form.quota_profile && <>
            <label className="field">{t("حجم کل (گیگابایت)")}<input className="input" required dir="ltr" value={form.quota_gb} onChange={set('quota_gb')} /></label>
            <label className="field">{t("حداکثر تعداد فایل")}<input className="input" required dir="ltr" value={form.max_files} onChange={set('max_files')} /></label>
          </>}
        </div>
        <p className="muted">{t("حساب با گذرواژه موقت ایجاد می‌شود و در اولین ورود باید گذرواژه تغییر کند. مدیر مستقیم، محدوده مشاهده و مدیریت حساب را تعیین می‌کند.")}</p>
        <div className="modal-actions"><button className="btn primary" disabled={working}>{working ? 'در حال ایجاد…' : 'ایجاد حساب'}</button><button type="button" className="btn" onClick={onClose}>{t("انصراف")}</button></div>
      </form>
    </Modal>
  );
}

function ImportDialog({ onClose, onDone }: { onClose: () => void; onDone: (i: IssuedPassword | null) => void }) {
  const { locale } = useLocale();
  const t = (value: string) => translate(value, locale);
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<{ line: number; ok: boolean; email?: string; temporaryPassword?: string; code?: string; errors?: { field: string; code: string }[] }[] | null>(null);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);

  const run = async () => {
    if (!file) return;
    setError(''); setWorking(true);
    try {
      const csv = await file.text();
      const result = await api<typeof rows>('/api/v1/users/import', { method: 'POST', body: json({ csv }) });
      setRows(result);
    } catch (e) { setError(msg(e)); }
    finally { setWorking(false); }
  };

  const created = rows?.filter((r) => r.ok) ?? [];
  const failed = rows?.filter((r) => !r.ok) ?? [];
  const issued: IssuedPassword | null = created.length ? { title: `${fa(created.length, locale)} کاربر ساخته شد`, rows: created.map((r) => ({ label: r.email ?? '', password: r.temporaryPassword ?? '' })) } : null;

  return (
    <Modal title={t("ورود گروهی کاربران از CSV")} onClose={onClose}>
      {!rows && <>
        <div className="muted" style={{ marginBottom: 12 }}>
          ستون‌ها: first_name، last_name، email، org_unit، و یکی از این دو: quota_profile یا quota_gb + max_files. ستون‌های اختیاری: phone، employee_code، job_title، role (پیش‌فرض کاربر). جداکننده‌ی «,» یا «;» پذیرفته می‌شود.
        </div>
        {error && <div className="notice error">{error}</div>}
        <input type="file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <div className="modal-actions"><button className="btn primary" disabled={!file || working} onClick={() => void run()}>{working ? 'در حال بررسی…' : 'ورود فایل'}</button><button className="btn" onClick={onClose}>{t("انصراف")}</button></div>
      </>}
      {rows && <>
        <div className={`notice ${failed.length ? '' : 'success'}`}>{fa(created.length, locale)} ردیف ساخته شد، {fa(failed.length, locale)} ردیف ناموفق.</div>
        {failed.length > 0 && <div className="table-wrap" style={{ maxHeight: 260, overflow: 'auto' }}><table><thead><tr><th>{t("ردیف")}</th><th>{t("خطا")}</th></tr></thead><tbody>{failed.map((r) => <tr key={r.line}><td>{fa(r.line, locale)}</td><td>{r.errors?.map((x) => x.field).join('، ') || r.code}</td></tr>)}</tbody></table></div>}
        <div className="modal-actions">
          {issued && <button className="btn primary" onClick={() => onDone(issued)}>{t("نمایش گذرواژه‌های موقت")}</button>}
          <button className="btn" onClick={() => onDone(null)}>{t("بستن")}</button>
        </div>
      </>}
    </Modal>
  );
}

function LimitsDialog({ user, onClose, onDone }: { user: AdminUser; onClose: () => void; onDone: () => void }) {
  const { locale } = useLocale();
  const t = (value: string) => translate(value, locale);
  const [gb, setGb] = useState(user.quotaBytes ? (Number(user.quotaBytes) / GB).toString() : '5');
  const [files, setFiles] = useState(String(user.maxFiles ?? 1000));
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const used = Number(user.usage.usedBytes) + Number(user.usage.reservedBytes);
  const newQuota = Math.round(Number(gb) * GB);
  const below = user.quotaBytes !== null && newQuota < used;

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setError(''); setWorking(true);
    try {
      await api(`/api/v1/users/${user.id}/limits`, { method: 'PATCH', body: json({ quotaBytes: String(newQuota), maxFiles: Number(files) }) });
      onDone();
    } catch (err) { setError(msg(err)); }
    finally { setWorking(false); }
  };

  return (
    <Modal title={`سهمیه‌ی ${user.firstName} ${user.lastName}`} onClose={onClose}>
      <form onSubmit={save}>
        {error && <div className="notice error">{error}</div>}
        <div className="muted" style={{ marginBottom: 12 }}>مصرف فعلی: {bytes(used, locale)} · فایل‌ها: {fa(user.usage.fileCount, locale)}</div>
        <div className="form-grid">
          <label className="field">{t("حجم کل (گیگابایت)")}<input className="input" required dir="ltr" value={gb} onChange={(e) => setGb(e.target.value)} /></label>
          <label className="field">{t("حداکثر تعداد فایل")}<input className="input" required dir="ltr" value={files} onChange={(e) => setFiles(e.target.value)} /></label>
        </div>
        {below && <div className="notice error" style={{ marginTop: 12 }}>{t("سهمیه‌ی جدید از مصرف فعلی کمتر است. کاربر تا کم شدن مصرف، آپلود جدید نخواهد داشت.")}</div>}
        <div className="modal-actions"><button className="btn primary" disabled={working}>{t("ذخیره سهمیه")}</button><button type="button" className="btn" onClick={onClose}>{t("انصراف")}</button></div>
      </form>
    </Modal>
  );
}

function OrgDialog({ orgUnits, onClose, onDone }: { orgUnits: OrgUnit[]; onClose: () => void; onDone: () => void }) {
  const { locale } = useLocale();
  const t = (value: string) => translate(value, locale);
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('');
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    try { await api('/api/v1/org-units', { method: 'POST', body: json({ name, parentId: parentId || null }) }); onDone(); }
    catch (err) { setError(msg(err)); }
  };
  return (
    <Modal title={t("واحد سازمانی جدید")} onClose={onClose}>
      <form onSubmit={submit}>
        {error && <div className="notice error">{error}</div>}
        <label className="field">{t("نام واحد")}<input className="input" required value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="field">{t("واحد بالادست (اختیاری)")}<select className="input" value={parentId} onChange={(e) => setParentId(e.target.value)}><option value="">{t("واحد ریشه")}</option>{orgUnits.map((o) => <option key={o.id} value={o.id}>{o.parentId ? '↳ ' : ''}{o.name}</option>)}</select></label>
        <div className="modal-actions"><button className="btn primary">{t("ایجاد واحد")}</button><button type="button" className="btn" onClick={onClose}>{t("انصراف")}</button></div>
      </form>
    </Modal>
  );
}

function ProfilesDialog({ profiles, onClose, onDone }: { profiles: Profile[]; onClose: () => void; onDone: () => void }) {
  const { locale } = useLocale();
  const t = (value: string) => translate(value, locale);
  const [name, setName] = useState('');
  const [gb, setGb] = useState('5');
  const [files, setFiles] = useState('1000');
  const [error, setError] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    try {
      await api('/api/v1/quota-profiles', { method: 'PUT', body: json({ name, quotaBytes: String(Math.round(Number(gb) * GB)), maxFiles: Number(files) }) });
      onDone();
    } catch (err) { setError(msg(err)); }
  };
  return (
    <Modal title={t("قالب‌های سهمیه")} onClose={onClose}>
      {profiles.length > 0 && <div className="table-wrap" style={{ marginBottom: 16 }}><table><thead><tr><th>{t("نام")}</th><th>{t("حجم")}</th><th>{t("فایل")}</th></tr></thead><tbody>{profiles.map((p) => <tr key={p.name}><td>{p.name}</td><td>{bytes(p.quotaBytes, locale)}</td><td>{fa(p.maxFiles, locale)}</td></tr>)}</tbody></table></div>}
      <form onSubmit={save}>
        {error && <div className="notice error">{error}</div>}
        <div className="form-grid">
          <label className="field">{t("نام قالب")}<input className="input" required value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="field">{t("حجم (گیگابایت)")}<input className="input" required dir="ltr" value={gb} onChange={(e) => setGb(e.target.value)} /></label>
          <label className="field">{t("حداکثر تعداد فایل")}<input className="input" required dir="ltr" value={files} onChange={(e) => setFiles(e.target.value)} /></label>
        </div>
        <p className="muted">{t("اگر نام تکراری باشد، قالب قبلی به‌روز می‌شود. تغییر قالب روی کاربران موجود اثری ندارد.")}</p>
        <div className="modal-actions"><button className="btn primary">{t("ذخیره قالب")}</button><button type="button" className="btn" onClick={onClose}>{t("بستن")}</button></div>
      </form>
    </Modal>
  );
}


function TransferManagerDialog({ user, managers, onClose, onDone }: { user: AdminUser; managers: AdminUser[]; onClose: () => void; onDone: (managerId: string) => Promise<void> }) {
  const { locale } = useLocale();
  const t = (value: string) => translate(value, locale);
  const [managerId, setManagerId] = useState(user.managedBy ?? '');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!managerId || managerId === user.id) return;
    setWorking(true); setError('');
    try { await onDone(managerId); }
    catch (e) { setError(msg(e)); }
    finally { setWorking(false); }
  };
  return (
    <Modal title={t("انتقال کاربر به مدیر دیگر")} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="muted">{user.firstName} {user.lastName} · {user.email}</p>
        {error && <div className="notice error">{error}</div>}
        <label className="field">{t("مدیر مستقیم جدید")}
          <select className="input" required value={managerId} onChange={(e) => setManagerId(e.target.value)}>
            <option value="">{t("انتخاب مدیر")}</option>
            {managers.map((m) => <option key={m.id} value={m.id}>{m.firstName} {m.lastName} — {roleNames[m.role]}</option>)}
          </select>
        </label>
        <div className="notice">{t("انتقال فقط در چارچوب سلسله‌مراتب مجاز انجام می‌شود و در گزارش حسابرسی ثبت خواهد شد.")}</div>
        <div className="modal-actions"><button className="btn primary" disabled={working || !managerId}>{t("تأیید انتقال")}</button><button type="button" className="btn" onClick={onClose}>{t("انصراف")}</button></div>
      </form>
    </Modal>
  );
}


function GroupsDialog({ groups, users, onClose, onDone }: { groups: OrgGroup[]; users: AdminUser[]; onClose: () => void; onDone: () => void }) {
  const { locale } = useLocale();
  const t = (value: string) => translate(value, locale);
  const [selectedGroup, setSelectedGroup] = useState('');
  const [name, setName] = useState('');
  const [members, setMembers] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const current = groups.find((g) => g.id === selectedGroup);
  useEffect(() => { setMembers(current?.memberIds ?? []); setName(current?.name ?? ''); }, [selectedGroup, current?.name]);
  const toggle = (id: string) => setMembers((old) => old.includes(id) ? old.filter((x) => x !== id) : [...old, id]);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setError(''); setWorking(true);
    try {
      if (current) await api(`/api/v1/groups/${current.id}/members`, { method: 'PUT', body: json({ memberIds: members }) });
      else await api('/api/v1/groups', { method: 'POST', body: json({ name, memberIds: members }) });
      onDone();
    } catch (e) { setError(msg(e)); }
    finally { setWorking(false); }
  };
  return (
    <Modal title={t("گروه‌های سازمانی")} onClose={onClose}>
      <div className="field"><label>{t("گروه موجود")}</label><select className="input" value={selectedGroup} onChange={(e) => setSelectedGroup(e.target.value)}><option value="">{t("ایجاد گروه جدید")}</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
      <form onSubmit={save}>
        {!current && <label className="field">{t("نام گروه")}<input className="input" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></label>}
        <div className="muted" style={{ margin: '12px 0' }}>{t("اعضای گروه؛ فقط کاربران مجاز در محدوده مدیریتی شما قابل انتخاب هستند.")}</div>
        <div style={{ maxHeight: 280, overflow: 'auto', border: '1px solid var(--line)', borderRadius: 10, padding: 10 }}>
          {users.map((u) => <label key={u.id} style={{ display: 'flex', gap: 8, padding: '6px 0' }}><input type="checkbox" checked={members.includes(u.id)} onChange={() => toggle(u.id)} />{u.firstName} {u.lastName} — {u.email}</label>)}
          {!users.length && <div className="muted">{t("کاربری برای افزودن وجود ندارد.")}</div>}
        </div>
        {error && <div className="notice error">{error}</div>}
        <div className="modal-actions"><button className="btn primary" disabled={working || (!current && !name.trim())}>{current ? t("ذخیره اعضا") : t("ایجاد گروه")}</button><button type="button" className="btn" onClick={onClose}>{t("انصراف")}</button></div>
      </form>
    </Modal>
  );
}


function SessionsDialog({ user, onClose, onDone }: { user: AdminUser; onClose: () => void; onDone: () => void }) {
  const { locale } = useLocale();
  const t = (value: string) => translate(value, locale);
  const [sessions, setSessions] = useState<UserSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const load = async () => {
    setLoading(true); setError('');
    try { setSessions(await api<UserSession[]>(`/api/v1/users/${user.id}/sessions`)); }
    catch (e) { setError(msg(e)); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [user.id]);
  const revoke = async (session: UserSession) => {
    if (!window.confirm(t("این نشست فوراً خاتمه داده شود؟"))) return;
    setBusyId(session.id); setError('');
    try {
      await api(`/api/v1/users/${user.id}/sessions/${session.id}`, { method: 'DELETE' });
      await load(); onDone();
    } catch (e) { setError(msg(e)); }
    finally { setBusyId(''); }
  };
  const fmt = (value: number) => new Intl.DateTimeFormat(locale === 'fa' ? 'fa-IR' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
  return (
    <Modal title={t("نشست‌های کاربر")} onClose={onClose}>
      <p className="muted">{user.firstName} {user.lastName} — {user.email}</p>
      {error && <div className="notice error">{error}</div>}
      {loading ? <div className="muted">{t("در حال بارگذاری…")}</div> : <div className="table-wrap"><table><thead><tr><th>{t("دستگاه")}</th><th>{t("IP")}</th><th>{t("مرورگر / سیستم")}</th><th>{t("ایجاد")}</th><th>{t("آخرین فعالیت")}</th><th>{t("انقضا")}</th><th>{t("وضعیت")}</th><th>{t("عملیات")}</th></tr></thead><tbody>
        {sessions.map((session) => <tr key={session.id}><td>{session.deviceLabel ?? '—'}</td><td dir="ltr">{session.ipAddress ?? '—'}</td><td dir="ltr" style={{ maxWidth: 220, overflowWrap: 'anywhere' }}>{session.userAgent ?? '—'}</td><td>{fmt(session.createdAt)}</td><td>{fmt(session.lastSeenAt)}</td><td>{fmt(session.expiresAt)}</td><td>{session.revokedAt === null ? t("فعال") : t("خاتمه‌یافته")}</td><td>{session.revokedAt === null ? <button className="btn small danger" disabled={busyId === session.id} onClick={() => void revoke(session)}>{t("خاتمه نشست")}</button> : '—'}</td></tr>)}
      </tbody></table>{!sessions.length && <div className="empty">{t("نشستی ثبت نشده است.")}</div>}</div>}
      <div className="modal-actions"><button className="btn" onClick={() => void load()}>{t("بروزرسانی")}</button><button className="btn" onClick={onClose}>{t("بستن")}</button></div>
    </Modal>
  );
}


function CustomRolesDialog({ users, roles, allowManagerRole, onClose, onDone }: { users: AdminUser[]; roles: CustomRole[]; allowManagerRole: boolean; onClose: () => void; onDone: () => void }) {
  const { locale } = useLocale();
  const t = (value: string) => translate(value, locale);
  const [name, setName] = useState('');
  const [baseRole, setBaseRole] = useState<'user' | 'region_manager'>('user');
  const [permissions, setPermissions] = useState<string[]>(['VIEW', 'DOWNLOAD']);
  const [denyPermissions, setDenyPermissions] = useState<string[]>([]);
  const [targetId, setTargetId] = useState(users[0]?.id ?? '');
  const [roleId, setRoleId] = useState('');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const compatible = roles.filter((r) => r.baseRole === users.find((u) => u.id === targetId)?.role);
  const create = async (e: React.FormEvent) => {
    e.preventDefault(); setWorking(true); setError('');
    try {
      await api('/api/v1/custom-roles', { method: 'POST', body: json({ name, baseRole, permissions, denyPermissions }) });
      onDone();
    } catch (e) { setError(msg(e)); }
    finally { setWorking(false); }
  };
  const assign = async (e: React.FormEvent) => {
    e.preventDefault(); setWorking(true); setError('');
    try {
      await api(`/api/v1/users/${targetId}/custom-role`, { method: 'PUT', body: json({ roleId: roleId || null }) });
      onDone();
    } catch (e) { setError(msg(e)); }
    finally { setWorking(false); }
  };
  const toggle = (permission: string) => { setPermissions((old) => old.includes(permission) ? old.filter((p) => p !== permission) : [...old, permission]); setDenyPermissions((old) => old.filter((p) => p !== permission)); };
  const toggleDeny = (permission: string) => { setDenyPermissions((old) => old.includes(permission) ? old.filter((p) => p !== permission) : [...old, permission]); setPermissions((old) => old.filter((p) => p !== permission)); };
  return (
    <Modal title={t("نقش‌ها و مجوزهای سفارشی")} onClose={onClose}>
      <div className="notice">{t("مجوزهای افزایشی به نقش پایه اضافه می‌شوند؛ مجوزهای منع‌کننده بر مجوزهای مدیریتی، اشتراک و ACL مقدم‌اند. مالک فایل و مدیر ارشد مستثنا هستند.")}</div>
      {error && <div className="notice error">{error}</div>}
      <form onSubmit={create}>
        <h4>{t("تعریف پروفایل جدید")}</h4>
        <label className="field">{t("نام نقش")}<input className="input" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="field">{t("نقش پایه")}<select className="input" value={baseRole} onChange={(e) => setBaseRole(e.target.value as 'user' | 'region_manager')}><option value="user">{t("کاربر")}</option>{allowManagerRole && <option value="region_manager">{t("مدیر منطقه")}</option>}</select></label>
        <h5>{t("مجوزهای افزایشی")}</h5><div className="toolbar">{['VIEW','DOWNLOAD','UPLOAD','EDIT_METADATA','DELETE','SHARE','MANAGE_VERSIONS','MANAGE_ACL'].map((p) => <label key={p}><input type="checkbox" checked={permissions.includes(p)} onChange={() => toggle(p)} /> {p}</label>)}</div><h5>{t("مجوزهای منع‌کننده")}</h5><div className="toolbar">{['VIEW','DOWNLOAD','UPLOAD','EDIT_METADATA','DELETE','SHARE','MANAGE_VERSIONS','MANAGE_ACL'].map((p) => <label key={p}><input type="checkbox" checked={denyPermissions.includes(p)} onChange={() => toggleDeny(p)} /> {p}</label>)}</div>
        <div className="modal-actions"><button className="btn primary" disabled={working || !name.trim()}>{t("ایجاد پروفایل")}</button></div>
      </form>
      <hr style={{ border: 0, borderTop: '1px solid var(--line)', margin: '18px 0' }} />
      <form onSubmit={assign}>
        <h4>{t("اختصاص نقش به کاربر")}</h4>
        <label className="field">{t("کاربر")}<select className="input" value={targetId} onChange={(e) => { setTargetId(e.target.value); setRoleId(''); }} required>{users.map((u) => <option key={u.id} value={u.id}>{u.firstName} {u.lastName} — {roleNames[u.role]}</option>)}</select></label>
        <label className="field">{t("پروفایل نقش")}<select className="input" value={roleId} onChange={(e) => setRoleId(e.target.value)}><option value="">{t("بدون نقش سفارشی")}</option>{compatible.map((r) => <option key={r.id} value={r.id}>{r.name} · +{r.permissions.join(', ')} · −{(r.denyPermissions ?? []).join(', ')}</option>)}</select></label>
        <div className="muted">{t("نقش‌های سفارشی فقط به کاربران با نقش پایه سازگار و در همان واحد سازمانی اختصاص داده می‌شوند.")}</div>
        <div className="modal-actions"><button className="btn primary" disabled={working || !targetId}>{t("ذخیره تخصیص")}</button><button type="button" className="btn" onClick={onClose}>{t("بستن")}</button></div>
      </form>
    </Modal>
  );
}
