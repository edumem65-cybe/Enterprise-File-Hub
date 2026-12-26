'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, json, setCsrfToken, uploadTus, type UploadProgress } from '@/lib/api';
import { translate, type Locale } from '@/lib/i18n';
import { useLocale } from '@/components/locale-provider';
import { IssuedPasswordDialog, type IssuedPassword } from '@/components/issued-password-dialog';
import { PasswordInput } from '@/components/password-input';
import { UsersAdmin } from '@/components/users-admin';
import { ScanCenter } from '@/components/scan-center';
import { ReportsDashboard } from '@/components/reports-dashboard';
import { DocumentManagementPanel } from '@/components/document-management';
import { Dialog, Dropdown, EmptyState, LoadingState, Pagination, StatusBadge, Toast } from '@/components/ui-primitives';
import { FolderTree } from '@/components/folder-tree';
import { ProfileSessions } from '@/components/profile-sessions';
import '@/components/tree.css';

type User = { id: string; role: string; email: string; firstName: string; lastName: string; status: string; orgUnit?: string | null; quotaBytes: string; maxFiles: number; mustChangePassword: boolean };
type Usage = { usedBytes: string; reservedBytes: string; fileCount: number; reservedFiles: number };
type Folder = { id: string; parentId: string | null; name: string };
type FileItem = { id: string; name: string; folderId: string; sizeBytes: string; scanState: string; versionCount: number; currentVersionId: string | null; updatedAt: number };
type Browse = { folder: Folder | null; breadcrumb: { id: string; name: string }[]; folders: Folder[]; files: FileItem[] };
type Version = { id: string; versionNo: number; sizeBytes: string; scanState: string; createdBy: string; current: boolean; createdAt?: number };
type Share = { id: string; principalId: string; principalType?: 'user' | 'group'; permissions: string[]; expiresAt: number | null; createdAt: number };
type PublicShareLink = { id: string; expiresAt: number; revokedAt: number | null; createdAt: number; passwordProtected: boolean };
type Target = { id: string; firstName: string; lastName: string; email: string; kind?: 'user' | 'group' };
type TrashItem = { fileId: string; name: string; sizeBytes: string; trashedAt: number; ownerId: string; purgeAfter?: number; purgeEligible?: boolean; purgeBlockedBy?: string[] };
type Audit = { id: string; action: string; actorId: string | null; resourceType: string | null; resourceId: string | null; at: number; outcome: string };
type AccessRequest = { id: string; fileId: string; requesterId: string; ownerId: string; permissions: string[]; reason: string; status: 'pending' | 'approved' | 'denied' | 'cancelled'; decidedBy: string | null; decidedAt: number | null; createdAt: number };
type Quarantine = { versionId: string; fileId: string; fileName: string; scanState: string; rejectReason?: string | null; createdAt?: number };

const roleNames: Record<string, string> = { super_admin: 'مدیر ارشد', region_manager: 'مدیر منطقه', user: 'کاربر' };
const bytes = (n: string | number | bigint, locale: Locale = 'fa') => {
  const value = Number(n);
  if (!Number.isFinite(value)) return '—';
  if (value < 1024) return `${value} ${locale === 'fa' ? 'بایت' : 'bytes'}`;
  const units = locale === 'fa' ? ['کیلوبایت', 'مگابایت', 'گیگابایت', 'ترابایت'] : ['KB', 'MB', 'GB', 'TB'];
  let size = value / 1024, i = 0;
  while (size >= 1024 && i < units.length - 1) { size /= 1024; i++; }
  return `${new Intl.NumberFormat(locale === 'fa' ? 'fa-IR' : 'en-US', { maximumFractionDigits: 1 }).format(size)} ${units[i]}`;
};
const num = (n: number, locale: Locale = 'fa') => new Intl.NumberFormat(locale === 'fa' ? 'fa-IR' : 'en-US').format(n);
const date = (n?: number, locale: Locale = 'fa') => n ? new Intl.DateTimeFormat(locale === 'fa' ? 'fa-IR' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(n)) : '—';
const scanLabel = (s: string, locale: Locale = 'fa') => translate(({ clean: 'سالم', queued: 'در صف اسکن', scanning: 'در حال اسکن', rejected: 'رد شده', failed: 'خطای اسکن', skipped_limit: 'نیازمند بررسی' }[s] ?? s), locale);
const scanClass = (s: string) => s === 'clean' ? 'clean' : ['queued', 'scanning'].includes(s) ? 'pending' : ['rejected', 'failed'].includes(s) ? s : '';
const percent = (part: number, total: number) => total > 0 ? Math.min(100, Math.round((part / total) * 100)) : 0;

export default function Home() {
  const [user, setUser] = useState<User | null>(null);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [section, setSection] = useState('files');
  const [pendingAccessFileId, setPendingAccessFileId] = useState('');
  const [browse, setBrowse] = useState<Browse | null>(null);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [searchResults, setSearchResults] = useState<FileItem[] | null>(null);
  const [notice, setNotice] = useState<{ text: string; kind: 'error' | 'success' | 'info' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploads, setUploads] = useState<UploadProgress[]>([]);
  const [modal, setModal] = useState<'versions' | 'shares' | 'folder-shares' | 'password' | null>(null);
  const [selectedFile, setSelectedFile] = useState<FileItem | null>(null);
  const [selectedFolder, setSelectedFolder] = useState<Folder | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const [selectedVersionIds, setSelectedVersionIds] = useState<string[]>([]);
  const [versionPurgeReason, setVersionPurgeReason] = useState('');
  const [versionDiff, setVersionDiff] = useState<{ leftVersionNo: number; rightVersionNo: number; diff: string; format: string } | null>(null);
  const [shares, setShares] = useState<Share[]>([]);
  const [publicLinks, setPublicLinks] = useState<PublicShareLink[]>([]);
  const [publicPassword, setPublicPassword] = useState('');
  const [createdPublicUrl, setCreatedPublicUrl] = useState('');
  const [targets, setTargets] = useState<Target[]>([]);
  const [targetId, setTargetId] = useState('');
  const [sharePermissions, setSharePermissions] = useState<string[]>(['VIEW', 'DOWNLOAD']);
  const [shareExpiry, setShareExpiry] = useState('');
  const [trash, setTrash] = useState<TrashItem[]>([]);
  const [selectedTrashIds, setSelectedTrashIds] = useState<string[]>([]);
  const [sharedFiles, setSharedFiles] = useState<FileItem[]>([]);
  const [favoriteFiles, setFavoriteFiles] = useState<FileItem[]>([]);
  const [recentFiles, setRecentFiles] = useState<FileItem[]>([]);
  const [sharedFolders, setSharedFolders] = useState<Folder[]>([]);
  const [audit, setAudit] = useState<Audit[]>([]);
  const [quarantine, setQuarantine] = useState<Quarantine[]>([]);
  const [issued, setIssued] = useState<IssuedPassword | null>(null);
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [sortBy, setSortBy] = useState<'name' | 'date' | 'size' | 'type'>('date');
  const [filePage, setFilePage] = useState(1);
  const [scanFilter, setScanFilter] = useState('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [appearance, setAppearance] = useState<'light' | 'dark'>('light');
  const [layoutDirection, setLayoutDirection] = useState<'rtl' | 'ltr'>('rtl');
  const { locale, setLocale } = useLocale();
  const t = (value: string) => translate(value, locale);
  const formatBytes = (value: string | number | bigint): string => bytes(value, locale);
  const formatNum = (value: number): string => num(value, locale);
  const formatDate = (value?: number): string => date(value, locale);
  const scanText = (value: string): string => scanLabel(value, locale);

  useEffect(() => {
    const requestedFileId = new URLSearchParams(window.location.search).get('requestAccess') ?? '';
    if (/^[0-9a-f-]{36}$/i.test(requestedFileId)) {
      setPendingAccessFileId(requestedFileId);
      setSection('access-requests');
    }
  }, []);

  useEffect(() => {
    const savedTheme = window.localStorage.getItem('filehub:theme');
    const savedDirection = window.localStorage.getItem('filehub:direction');
    if (savedTheme === 'light' || savedTheme === 'dark') setAppearance(savedTheme);
    if (savedDirection === 'rtl' || savedDirection === 'ltr') setLayoutDirection(savedDirection);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = appearance;
    document.documentElement.lang = locale;
    document.documentElement.dir = layoutDirection;
    window.localStorage.setItem('filehub:theme', appearance);
    window.localStorage.setItem('filehub:direction', layoutDirection);
  }, [appearance, layoutDirection, locale]);

  const showError = useCallback((error: unknown) => setNotice({ text: translate(error instanceof ApiError ? error.code : error instanceof Error ? error.message : 'خطای نامشخص', locale), kind: 'error' }), [locale]);

  const trackUpload = useCallback((p: UploadProgress) => setUploads((old) => {
    const next = [...old]; const index = next.findIndex((x) => x.name === p.name);
    if (index >= 0) next[index] = p; else next.push(p);
    return next.slice(-8);
  }), []);

  const loadMe = useCallback(async () => {
    try {
      const result = await api<{ user: User; usage: Usage; csrfToken: string }>('/api/v1/auth/me');
      setCsrfToken(result.csrfToken);
      setUser(result.user);
      setUsage(result.usage);
    } catch { setCsrfToken(null); setUser(null); }
    finally { setChecking(false); }
  }, []);

  const loadBrowse = useCallback(async (id: string | null = null) => {
    const path = id ? `/api/v1/folders/${encodeURIComponent(id)}` : '/api/v1/folders';
    const data = await api<Browse>(path);
    setBrowse(data);
    setFolderId(id);
    setFilePage(1);
    setSelectedIds([]);
    setSearchResults(null);
  }, []);

  useEffect(() => { void loadMe(); }, [loadMe]);
  useEffect(() => { if (user) void loadBrowse(null).catch(showError); }, [user, loadBrowse, showError]);

  const run = async (work: () => Promise<unknown>, success?: string) => {
    setBusy(true); setNotice(null);
    try { await work(); if (success) setNotice({ text: success, kind: 'success' }); }
    catch (e) { showError(e); }
    finally { setBusy(false); }
  };

  const login = async (event: React.FormEvent) => {
    event.preventDefault(); setLoginBusy(true); setLoginError('');
    try {
      const result = await api<{ user: User; usage: Usage; csrfToken: string }>('/api/v1/auth/login', { method: 'POST', body: json({ email, password }) });
      setCsrfToken(result.csrfToken); setUser(result.user); setUsage(result.usage); setPassword('');
    } catch (e) { setLoginError(e instanceof ApiError ? 'ایمیل یا گذرواژه نادرست است.' : 'ارتباط با سرور برقرار نشد.'); }
    finally { setLoginBusy(false); }
  };

  const logout = async () => { await run(async () => { await api('/api/v1/auth/logout', { method: 'POST' }); setCsrfToken(null); setUser(null); setBrowse(null); }, 'خروج انجام شد'); };

  const refreshUsage = async () => {
    const me = await api<{ user: User; usage: Usage; csrfToken: string }>('/api/v1/auth/me');
    setUsage(me.usage); setUser(me.user); setCsrfToken(me.csrfToken);
  };

  const searchFiles = async () => {
    if (search.trim().length < 2) return setNotice({ text: 'برای جست‌وجو حداقل دو نویسه وارد کنید.', kind: 'info' });
    await run(async () => { setSearchResults(await api<FileItem[]>(`/api/v1/files/search?q=${encodeURIComponent(search.trim())}`)); setFilePage(1); });
  };

  const createFolder = async () => {
    const name = window.prompt('نام پوشه جدید:');
    if (!name?.trim()) return;
    await run(async () => { await api('/api/v1/folders', { method: 'POST', body: json({ parentId: folderId, name }) }); await loadBrowse(folderId); }, 'پوشه ساخته شد');
  };

  const uploadChosen = async (chosen: File[]) => {
    if (!chosen.length) return;
    let destination = folderId;
    if (!destination) {
      const root = browse ?? await api<Browse>('/api/v1/folders');
      const existingFolder = root.folders.find((f) => f.name === 'بارگذاری‌ها');
      if (existingFolder) destination = existingFolder.id;
      else {
        const created = await api<{ folderId: string }>('/api/v1/folders', { method: 'POST', body: json({ parentId: null, name: 'بارگذاری‌ها' }) });
        destination = created.folderId;
      }
      setNotice({ text: 'فایل‌های انتخاب‌شده در پوشه «بارگذاری‌ها» ذخیره می‌شوند.', kind: 'info' });
    }
    for (const file of chosen) {
      try {
        await uploadTus(file, destination, trackUpload);
      } catch (e) {
        showError(e);
        setUploads((old) => [...old, { name: file.name, sent: 0, total: file.size, state: 'error' as const, message: e instanceof ApiError ? e.code : 'خطا در آپلود' }].slice(-8));
      }
    }
    await loadBrowse(destination);
    await refreshUsage();
  };

  const openVersions = async (file: FileItem) => {
    await run(async () => {
      setSelectedFile(file);
      setVersions(await api<Version[]>(`/api/v1/files/${file.id}/versions`));
      setSelectedVersionIds([]);
      setVersionDiff(null);
      setModal('versions');
    });
  };

  const openShares = async (file: FileItem) => {
    await run(async () => {
      setSelectedFile(file);
      const [s, t, links] = await Promise.all([
        api<Share[]>(`/api/v1/files/${file.id}/shares`),
        api<Target[]>('/api/v1/share-targets'),
        api<PublicShareLink[]>(`/api/v1/files/${file.id}/public-links`),
      ]);
      setShares(s); setTargets(t); setPublicLinks(links); setCreatedPublicUrl(''); setPublicPassword(''); setTargetId(t[0]?.id ?? ''); setModal('shares');
    });
  };

  const openFolderShares = async (folder: Folder) => {
    await run(async () => {
      setSelectedFolder(folder); setSelectedFile(null);
      const [s, t] = await Promise.all([
        api<Share[]>(`/api/v1/folders/${folder.id}/shares`),
        api<Target[]>('/api/v1/share-targets'),
      ]);
      setShares(s); setTargets(t); setTargetId(t[0]?.id ?? ''); setSharePermissions(['VIEW', 'UPLOAD']); setModal('folder-shares');
    });
  };

  const createFolderShare = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedFolder || !targetId || !sharePermissions.length) return;
    await run(async () => {
      await api(`/api/v1/folders/${selectedFolder.id}/shares`, { method: 'POST', body: json({
        targetUserId: targetId, permissions: sharePermissions,
        expiresAt: shareExpiry ? new Date(shareExpiry).getTime() : null,
      }) });
      setShares(await api<Share[]>(`/api/v1/folders/${selectedFolder.id}/shares`));
    }, 'دسترسی پوشه ثبت شد');
  };

  const createShare = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedFile || !targetId || !sharePermissions.length) return;
    await run(async () => {
      await api(`/api/v1/files/${selectedFile.id}/shares`, { method: 'POST', body: json({
        targetUserId: targetId, permissions: sharePermissions,
        expiresAt: shareExpiry ? new Date(shareExpiry).getTime() : null,
      }) });
      setShares(await api<Share[]>(`/api/v1/files/${selectedFile.id}/shares`));
    }, 'اشتراک ثبت شد');
  };

  const createPublicLink = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedFile) return;
    const expiresAt = shareExpiry ? new Date(shareExpiry).getTime() : Date.now() + 7 * 24 * 60 * 60 * 1000;
    await run(async () => {
      const created = await api<{ id: string; token: string; expiresAt: number }>(`/api/v1/files/${selectedFile.id}/public-links`, { method: 'POST', body: json({ expiresAt, password: publicPassword }) });
      setCreatedPublicUrl(window.location.origin + '/public-share/' + created.token);
      setPublicPassword('');
      setPublicLinks(await api<PublicShareLink[]>(`/api/v1/files/${selectedFile.id}/public-links`));
    }, 'لینک عمومی امن ساخته شد');
  };

  const purgeSelectedVersions = () => {
    if (!selectedFile || selectedVersionIds.length === 0) return;
    if (versionPurgeReason.trim().length < 5) { setNotice({ text: t('purge_reason_required'), kind: 'error' }); return; }
    if (!window.confirm(t('نسخه‌های انتخاب‌شده برای همیشه حذف می‌شوند؛ نسخه جاری، نسخه‌های قفل‌شده و حداقل نسخه‌های نگهداری‌شده محافظت می‌شوند. ادامه می‌دهید؟'))) return;
    void run(async () => {
      const result = await api<{ purged: string[]; failed: Array<{ versionId: string; code: string }> }>('/api/v1/files/' + selectedFile.id + '/versions/purge-batch', { method: 'POST', body: json({ versionIds: selectedVersionIds, reason: versionPurgeReason.trim() }) });
      setSelectedVersionIds([]); setVersionDiff(null); setVersionPurgeReason('');
      setVersions(await api<Version[]>('/api/v1/files/' + selectedFile.id + '/versions'));
      await loadBrowse(folderId); await refreshUsage();
      setNotice({ text: locale === 'fa' ? String(result.purged.length) + ' نسخه حذف شد؛ ' + String(result.failed.length) + ' نسخه محافظت شد.' : String(result.purged.length) + ' versions deleted; ' + String(result.failed.length) + ' protected.', kind: result.failed.length ? 'info' : 'success' });
    });
  };

  const downloadSelectedVersions = () => {
    if (!selectedFile || selectedVersionIds.length === 0) return;
    const params = new URLSearchParams({ fileId: selectedFile.id, ids: selectedVersionIds.join(',') });
    window.location.assign('/files-versions-zip?' + params.toString());
  };
  const downloadVersion = async (versionId: string) => {
    await run(async () => {
      const result = await api<{ url: string }>(`/api/v1/versions/${versionId}/download-url`, { method: 'POST', body: '{}' });
      window.location.assign(result.url);
    });
  };
  const previewVersion = async (versionId: string) => {
    const popup = window.open('about:blank', '_blank');
    if (!popup) { setNotice({ text: 'برای پیش‌نمایش، باز شدن پنجره جدید را در مرورگر مجاز کنید.', kind: 'info' }); return; }
    popup.opener = null;
    await run(async () => {
      try {
        const result = await api<{ url: string }>(`/api/v1/versions/${versionId}/preview-url`, { method: 'POST', body: '{}' });
        popup.location.assign(result.url);
      } catch (error) { popup.close(); throw error; }
    });
  };
  const canPreview = (name: string) => /\.(pdf|png|jpe?g|gif|webp|txt|docx|xlsx|pptx|odt|ods|odp)$/i.test(name);

  const loadTrash = async () => { await run(async () => { setTrash(await api<TrashItem[]>('/api/v1/trash')); setSection('trash'); }); };
  const loadSection = async (tab: string) => {
    await run(async () => {
      if (tab === 'shared') { const [files, folders] = await Promise.all([api<FileItem[]>('/api/v1/shared-files'), api<Folder[]>('/api/v1/shared-folders')]); setSharedFiles(files); setSharedFolders(folders); }
      if (tab === 'favorites') setFavoriteFiles(await api<FileItem[]>('/api/v1/favorites'));
      if (tab === 'recent') setRecentFiles(await api<FileItem[]>('/api/v1/recent'));
      if (tab === 'audit') setAudit(await api<Audit[]>('/api/v1/audit'));
      if (tab === 'quarantine') setQuarantine(await api<Quarantine[]>('/api/v1/quarantine'));
      if (tab === 'access-requests') { /* the panel owns its request refresh lifecycle */ }
      setSection(tab);
    });
  };

  const changePassword = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    await run(async () => {
      await api('/api/v1/auth/change-password', { method: 'POST', body: json({ currentPassword: data.get('currentPassword'), newPassword: data.get('newPassword') }) });
      setModal(null); await loadMe();
    }, 'گذرواژه تغییر کرد');
  };

  const selectAllTrash = (checked: boolean) => {
    if (!checked) { setSelectedTrashIds([]); return; }
    setSelectedTrashIds(trash.slice(0, 100).map((item) => item.fileId));
    if (trash.length > 100) setNotice({ text: t('حداکثر ۱۰۰ فایل را می‌توانید هم‌زمان انتخاب کنید.'), kind: 'info' });
  };
  const toggleTrashSelection = (fileId: string, checked: boolean) => {
    if (checked && selectedTrashIds.length >= 100 && !selectedTrashIds.includes(fileId)) {
      setNotice({ text: t('حداکثر ۱۰۰ فایل را می‌توانید هم‌زمان انتخاب کنید.'), kind: 'info' });
      return;
    }
    setSelectedTrashIds((old) => checked ? (old.includes(fileId) ? old : [...old, fileId]) : old.filter((id) => id !== fileId));
  };

  const restoreSelectedTrash = () => {
    if (!selectedTrashIds.length) return;
    void run(async () => {
      const result = await api<{ restored: string[]; failed: Array<{ fileId: string; code: string }> }>('/api/v1/trash/restore-batch', { method: 'POST', body: json({ fileIds: selectedTrashIds }) });
      setSelectedTrashIds([]);
      setTrash(await api<TrashItem[]>('/api/v1/trash'));
      if (result.failed.length) throw new Error(String(result.restored.length) + ' restored; ' + String(result.failed.length) + ' could not be restored because of conflicts or permissions.');
    }, 'فایل‌های انتخاب‌شده بازیابی شدند');
  };

  const purgeTrashItem = (item: TrashItem) => {
    const reason = window.prompt(`دلیل حذف دائمی «${item.name}» (الزامی):`);
    if (!reason?.trim()) return;
    if (!window.confirm('این فایل و همه‌ی نسخه‌هایش برای همیشه حذف می‌شوند و قابل بازگشت نیستند. ادامه می‌دهید؟')) return;
    void run(async () => {
      await api(`/api/v1/trash/${item.fileId}`, { method: 'DELETE', body: json({ reason: reason.trim() }) });
      setTrash(await api<TrashItem[]>('/api/v1/trash'));
      await refreshUsage();
    }, 'فایل برای همیشه حذف شد');
  };

  const trashBlockLabel = (code: string) => {
    const labels: Record<string, string> = {
      retention_period_active: 'مدت نگهداری به پایان نرسیده است',
      legal_hold: 'تحت نگهداری قانونی است',
      immutable_retention: 'دارای نسخه قفل‌شده در دوره نگهداری است',
      admin_required: 'حذف دائمی فقط برای مدیر ارشد مجاز است',
      policy_unavailable: 'سیاست نگهداری در دسترس نیست',
    };
    return t(labels[code] ?? code);
  };

  const purgeSelectedTrash = () => {
    if (!selectedTrashIds.length) return;
    const reason = window.prompt(t('دلیل حذف دائمی گروهی (حداقل ۵ نویسه):'));
    if (!reason?.trim() || reason.trim().length < 5) return;
    if (!window.confirm(t('این فایل‌ها و همه نسخه‌هایشان برای همیشه حذف می‌شوند. ادامه می‌دهید؟'))) return;
    void run(async () => {
      const selectedTrash = [...trash];
      const result = await api<{ purged: string[]; failed: Array<{ fileId: string; code: string }> }>('/api/v1/trash/purge-batch', { method: 'POST', body: json({ fileIds: selectedTrashIds, reason: reason.trim() }) });
      setSelectedTrashIds([]);
      setTrash(await api<TrashItem[]>('/api/v1/trash'));
      await refreshUsage();
      if (result.failed.length) {
        const reasonFa: Record<string, string> = {
          retention_period_active: 'مدت نگهداری به پایان نرسیده است',
          legal_hold: 'تحت نگهداری قانونی است',
          immutable_retention: 'دارای نسخه قفل‌شده در دوره نگهداری است',
          admin_required: 'حذف دائمی فقط برای مدیر ارشد مجاز است',
          retention_protected: 'سیاست نگهداری مانع حذف است',
          purge_reason_required: 'دلیل حذف معتبر ثبت نشده است',
          not_found: 'فایل یافت نشد یا قبلاً حذف شده است',
          unauthorized: 'مجوز حذف وجود ندارد',
          invalid_state: 'وضعیت فایل اجازه حذف نمی‌دهد',
        };
        const details = result.failed.slice(0, 5).map((item) => {
          const name = selectedTrash.find((file) => file.fileId === item.fileId)?.name ?? item.fileId.slice(0, 8);
          const why = locale === 'fa' ? (reasonFa[item.code] ?? item.code) : t(item.code);
          return name + ': ' + why;
        });
        const remaining = result.failed.length - details.length;
        const summary = locale === 'fa'
          ? `${result.purged.length} فایل حذف شد؛ ${result.failed.length} فایل حذف نشد.`
          : `${result.purged.length} files deleted; ${result.failed.length} files could not be deleted.`;
        setNotice({ text: summary + ' ' + details.join(' | ') + (remaining > 0 ? (locale === 'fa' ? ` و ${remaining} مورد دیگر` : ` and ${remaining} more`) : ''), kind: 'info' });
      } else {
        setNotice({ text: t('فایل‌های انتخاب‌شده برای همیشه حذف شدند'), kind: 'success' });
      }
    });
  };

  const nav = [
    { id: 'files', label: 'فایل‌های من', icon: '▤' },
    { id: 'documents', label: 'مدیریت اسناد', icon: '▧' },
    { id: 'shared', label: 'اشتراک‌گذاری‌شده با من', icon: '⇄' },
    { id: 'access-requests', label: 'درخواست‌های دسترسی', icon: '↗' },
    { id: 'favorites', label: 'علاقه‌مندی‌ها', icon: '★' },
    { id: 'recent', label: 'فایل‌های اخیر', icon: '◷' },
    { id: 'scan', label: 'اسکن آپلودها', icon: '⛨' },
    { id: 'trash', label: 'سطل زباله', icon: '⌫' },
    { id: 'profile', label: 'پروفایل و سهمیه', icon: '◉' },
    ...(user && user.role !== 'user' ? [{ id: 'users', label: 'مدیریت کاربران', icon: '♙' }, { id: 'audit', label: 'گزارش رویدادها', icon: '▧' }, { id: 'quarantine', label: 'قرنطینه', icon: '⚑' }] : []),
    ...(user && user.role !== 'user' ? [{ id: 'reports', label: 'داشبورد مدیریتی', icon: '▥' }] : []),
  ];

  if (checking) return <div className="login-page"><div className="login-card"><LoadingState label="در حال بررسی نشست کاربری…" /></div></div>;
  if (!user) return <main className="login-page"><form className="login-card" onSubmit={login}>
    <div className="login-tools"><button className="btn small" type="button" onClick={() => { const next = locale === 'fa' ? 'en' : 'fa'; setLocale(next); setLayoutDirection(next === 'fa' ? 'rtl' : 'ltr'); }} aria-label="Change language">{locale === 'fa' ? 'EN' : 'FA'}</button></div>
    <div className="brand"><span className="brand-mark">▣</span> {t('هاب فایل سازمانی')}</div>
    <h1>{t('ورود به حساب کاربری')}</h1><p className="muted">{t('برای دسترسی به فضای امن فایل‌های سازمانی وارد شوید.')}</p>
    {loginError && <div className="notice error">{t(loginError)}</div>}
    <label className="field">{t('ایمیل سازمانی')}<input className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" dir="ltr" /></label>
    <label className="field">{t('گذرواژه')}<PasswordInput autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
    <button className="btn primary" disabled={loginBusy}>{t(loginBusy ? 'در حال ورود…' : 'ورود امن')}</button>
    <div style={{ textAlign: 'center', marginTop: 12 }}><a className="muted" href="/forgot-password">گذرواژه را فراموش کرده‌اید؟</a></div>
    <div className="login-foot">{t('ارتباط امن · کنترل دسترسی سازمانی · ثبت رویدادها')}</div>
  </form></main>;

  const isAdmin = user.role !== 'user';
  const visibleFiles = [...(searchResults ?? browse?.files ?? [])]
    .filter((file) => scanFilter === 'all' || file.scanState === scanFilter)
    .sort((a, b) => sortBy === 'name' ? a.name.localeCompare(b.name, 'fa') :
      sortBy === 'size' ? Number(b.sizeBytes) - Number(a.sizeBytes) :
      sortBy === 'type' ? (a.name.split('.').pop() ?? '').localeCompare(b.name.split('.').pop() ?? '') :
      b.updatedAt - a.updatedAt);
  const pagedFiles = visibleFiles.slice((filePage - 1) * 20, filePage * 20);
  const toggleSelected = (id: string) => setSelectedIds((ids) => ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  const bulkTrash = async () => {
    if (!selectedIds.length || !window.confirm(selectedIds.length + ' فایل به سطل زباله منتقل شوند؟')) return;
    await run(async () => {
      for (const id of selectedIds) await api('/api/v1/files/' + id, { method: 'DELETE' });
      setSelectedIds([]);
      await loadBrowse(folderId);
      await refreshUsage();
    }, 'فایل‌های انتخاب‌شده به سطل زباله منتقل شدند');
  };
  const bulkDownload = () => {
    if (!selectedIds.length) return;
    if (selectedIds.length > 50) { setNotice({ text: 'حداکثر ۵۰ فایل را می‌توانید هم‌زمان دریافت کنید.', kind: 'info' }); return; }
    window.location.assign('/files-zip?ids=' + encodeURIComponent(selectedIds.join(',')));
  };
  const quotaTotal = Number(user.quotaBytes);
  const usedTotal = Number(usage?.usedBytes ?? 0) + Number(usage?.reservedBytes ?? 0);
  const remaining = Math.max(0, quotaTotal - usedTotal);
  const filesLeft = Math.max(0, user.maxFiles - (usage?.fileCount ?? 0));
  const pageTitle = t(({ files: 'مدیریت فایل‌ها', favorites: 'علاقه‌مندی‌ها', recent: 'فایل‌های اخیر', scan: 'اسکن آپلودها', trash: 'سطل زباله', profile: 'پروفایل و سهمیه', users: 'مدیریت کاربران', audit: 'گزارش رویدادها', quarantine: 'مرکز قرنطینه', reports: 'داشبورد مدیریتی', documents: 'مدیریت اسناد' } as Record<string, string>)[section] ?? 'مدیریت فایل‌ها');

  return <div className="shell">
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark">▣</span> {t("هاب فایل سازمانی")}</div>
      <div><div className="side-label">{t('فضای کاری')}</div><nav className="nav">{nav.map((item) => <button key={item.id} className={section === item.id ? 'active' : ''} onClick={() => item.id === 'trash' ? void loadTrash() : item.id === 'audit' || item.id === 'quarantine' || item.id === 'shared' || item.id === 'favorites' || item.id === 'recent' || item.id === 'access-requests' ? void loadSection(item.id) : item.id === 'files' ? (setSection('files'), void loadBrowse(null)) : setSection(item.id)}>{item.icon}　{t(item.label)}</button>)}</nav></div>
      <div className="side-footer"><div>{t(roleNames[user.role] ?? user.role)}</div><div style={{ marginTop: 7 }}>{user.email}</div></div>
    </aside>
    <main className="main">
      <header className="topbar"><h1>{pageTitle}</h1><div className="user-chip"><button className="btn small" onClick={() => { const next = locale === 'fa' ? 'en' : 'fa'; setLocale(next); setLayoutDirection(next === 'fa' ? 'rtl' : 'ltr'); }} aria-label="Change language">{locale === 'fa' ? 'EN' : 'FA'}</button><button className="btn small" onClick={() => setLayoutDirection((v) => v === 'rtl' ? 'ltr' : 'rtl')} aria-label={t('تغییر جهت چیدمان')}>{layoutDirection === 'rtl' ? 'LTR' : 'RTL'}</button><button className="btn small" onClick={() => setAppearance((v) => v === 'light' ? 'dark' : 'light')} aria-label={t("تغییر پوسته")}>{appearance === 'light' ? '◐' : '☀'}</button><div className="avatar">{user.firstName.slice(0, 1)}</div><span>{user.firstName} {user.lastName}</span><button className="btn small" onClick={() => setModal('password')}>{t('تغییر گذرواژه')}</button><button className="btn small" onClick={() => void logout()}>{t('خروج')}</button></div></header>
      <div className="content">
        {notice && <Toast kind={notice.kind} onDismiss={() => setNotice(null)}>{t(notice.text)}</Toast>}
        {section === 'profile' && <>
          <section className="panel" style={{ marginBottom: 18 }}>
            <div className="panel-head"><h3>{t('مشخصات کاربر')}</h3></div>
            <div style={{ padding: 20, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 14 }}>
              {[
                ['نام و نام خانوادگی', `${user.firstName} ${user.lastName}`],
                ['ایمیل', user.email],
                ['نقش', roleNames[user.role] ?? user.role],
                ['واحد سازمانی', user.orgUnit ?? '—'],
                ['وضعیت حساب', user.status === 'active' ? 'فعال' : 'غیرفعال'],
              ].map(([label, value]) => <div key={label} className="stat"><small>{t(label)}</small><strong style={{ fontSize: 15 }}>{t(value)}</strong></div>)}
            </div>
          </section>
          <section className="panel">
            <div className="panel-head"><h3>{t('حجم و سهمیه')}</h3><span className="muted">{percent(usedTotal, quotaTotal)}٪ استفاده شده</span></div>
            <div style={{ padding: 20 }}>
              <div className="progress" style={{ height: 12 }}><span style={{ width: `${percent(usedTotal, quotaTotal)}%` }} /></div>
              <div className="stats" style={{ marginTop: 18, marginBottom: 0 }}>
                <div className="stat"><small>{t('حجم کل سهمیه')}</small><strong>{formatBytes(quotaTotal)}</strong></div>
                <div className="stat"><small>{t("مصرف‌شده (شامل آپلودهای در حال انجام)")}</small><strong>{formatBytes(usedTotal)}</strong></div>
                <div className="stat"><small>{t('باقی‌مانده')}</small><strong>{formatBytes(remaining)}</strong></div>
              </div>
              <div className="muted" style={{ marginTop: 14 }}>تعداد فایل: {formatNum(usage?.fileCount ?? 0)} از {formatNum(user.maxFiles)} (باقی‌مانده: {formatNum(filesLeft)})</div>
            </div>
          </section>
          <ProfileSessions onSignedOut={() => { setUser(null); setCsrfToken(null); }} />
        </>}
        {section === 'scan' && <ScanCenter isManager={isAdmin} />}
        {section === 'files' && <>
          <div className="welcome"><div><h2>{locale === 'fa' ? `سلام ${user.firstName} 👋` : `Hello ${user.firstName} 👋`}</h2><div className="muted">{t('فایل‌ها و پوشه‌های فضای کاری خود را مدیریت کنید.')}</div></div><div className="toolbar"><button className="btn" onClick={() => void createFolder()}>＋ {t('پوشه جدید')}</button><label className="btn primary">↑ {t('بارگذاری فایل')}<input type="file" multiple hidden onChange={(event) => { const chosen = Array.from(event.target.files ?? []); event.target.value = ''; void uploadChosen(chosen); }} /></label></div></div>
          <div className="stats">
            <div className="stat"><small>{t('فضای مصرف‌شده')}</small><strong>{formatBytes(usage?.usedBytes ?? 0)}</strong><div className="muted">{t('از سهمیه')} {formatBytes(user.quotaBytes)}</div></div>
            <div className="stat"><small>{t('تعداد فایل‌ها')}</small><strong>{formatNum(usage?.fileCount ?? 0)}</strong><div className="muted">{t('حداکثر')} {formatNum(user.maxFiles)}</div></div>
            <div className="stat"><small>{t('فضای رزروشده برای آپلود')}</small><strong>{formatBytes(usage?.reservedBytes ?? 0)}</strong><div className="muted">{t('آپلودهای در حال انجام')}</div></div>
          </div>
          {uploads.length > 0 && <div className="panel" style={{ marginBottom: 18 }}><div className="panel-head"><h3>{t('وضعیت آپلودها')}</h3><button className="btn small" onClick={() => setUploads([])}>{t('پاک کردن فهرست')}</button></div><div className="upload-list">{uploads.map((u, i) => <div className="upload-row" key={u.name + i}><div className="upload-row-head"><span>{u.name}</span><span>{u.state === 'complete' ? 'ارسال شد؛ در انتظار اسکن' : u.state === 'error' ? u.message : `${Math.round(u.sent / Math.max(u.total, 1) * 100)}٪`}</span></div><div className="progress"><span style={{ width: `${u.sent / Math.max(u.total, 1) * 100}%` }} /></div></div>)}</div></div>}
          <div className="files-layout">
            <FolderTree
              selected={folderId}
              onSelect={(id) => void loadBrowse(id).catch(showError)}
              onChanged={() => { void loadBrowse(folderId).catch(showError); void refreshUsage(); }}
              onProgress={trackUpload}
              onError={showError}
              onMoveFile={(fileId, targetFolderId) => void run(async () => {
                await api('/api/v1/files/' + fileId, { method: 'PATCH', body: json({ folderId: targetFolderId }) });
                await loadBrowse(folderId);
              }, 'فایل به پوشه مقصد منتقل شد')}
              onMoveFolder={(movingFolderId, parentId) => void run(async () => {
                await api('/api/v1/folders/' + movingFolderId, { method: 'PATCH', body: json({ parentId }) });
                await loadBrowse(folderId);
              }, 'پوشه به مقصد منتقل شد')}
            />
            <section className="panel">
              <div className="panel-head"><div><h3>{t('مرورگر فایل')}</h3><div className="breadcrumbs" style={{ marginTop: 9 }}><button onClick={() => void loadBrowse(null)}>{t('فضای اصلی')}</button>{browse?.breadcrumb.map((crumb) => <span key={crumb.id}> / <button onClick={() => void loadBrowse(crumb.id)}>{crumb.name}</button></span>)}</div></div><div className="toolbar"><Dropdown label="مرتب‌سازی" value={sortBy} onChange={(value) => { setSortBy(value as typeof sortBy); setFilePage(1); }} options={[{ value: 'date', label: t('جدیدترین') }, { value: 'name', label: t('نام') }, { value: 'size', label: t('حجم') }, { value: 'type', label: t('نوع فایل') }]} /><Dropdown label="فیلتر وضعیت اسکن" value={scanFilter} onChange={(value) => { setScanFilter(value); setFilePage(1); }} options={[{ value: 'all', label: t('همه وضعیت‌ها') }, { value: 'clean', label: t('سالم') }, { value: 'queued', label: t('در صف اسکن') }, { value: 'scanning', label: t('در حال اسکن') }, { value: 'rejected', label: t('رد شده') }, { value: 'failed', label: t('خطای اسکن') }]} /><button className={viewMode === 'list' ? 'btn primary small' : 'btn small'} onClick={() => setViewMode('list')} aria-pressed={viewMode === 'list'}>{t("☷ فهرست")}</button><button className={viewMode === 'grid' ? 'btn primary small' : 'btn small'} onClick={() => setViewMode('grid')} aria-pressed={viewMode === 'grid'}>{t("▦ شبکه‌ای")}</button><input className="input search" placeholder={t("جست‌وجوی نام فایل…")} value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void searchFiles()} /><button className="btn" onClick={() => void searchFiles()}>{t('جست‌وجو')}</button>{searchResults && <button className="btn small" onClick={() => { setSearchResults(null); setSearch(''); }}>{t('پاک کردن')}</button>}</div></div>
              <div className="file-selection-bar">{selectedIds.length > 0 && <><span>{formatNum(selectedIds.length)} فایل انتخاب شده</span><button className="btn small" onClick={bulkDownload}>{t('دریافت ZIP')}</button><button className="btn small danger" onClick={() => void bulkTrash()}>{t('انتقال انتخاب‌شده‌ها به زباله')}</button><button className="btn small" onClick={() => setSelectedIds([])}>{t('لغو انتخاب')}</button></>}</div><div className="file-drop-zone" onDragOver={(e) => { e.preventDefault(); setDragActive(true); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragActive(false); }} onDrop={(e) => { e.preventDefault(); setDragActive(false); void uploadChosen(Array.from(e.dataTransfer.files)); }}><div className={dragActive ? 'drop-hint active' : 'drop-hint'}>{t("فایل‌ها را اینجا رها کنید تا در پوشه جاری بارگذاری شوند")}</div>{viewMode === 'grid' && <div className="file-grid">{(browse?.folders ?? []).map((folder) => <button className="file-card folder-card" key={folder.id} onClick={() => void loadBrowse(folder.id)}><span className="file-card-icon">▰</span><strong>{folder.name}</strong><small>{t('پوشه')}</small></button>)}{pagedFiles.map((file) => <article className="file-card" key={file.id} draggable onDragStart={(event) => { event.dataTransfer.setData('application/x-filehub-file', file.id); event.dataTransfer.effectAllowed = 'move'; }}><label className="file-card-select"><input type="checkbox" checked={selectedIds.includes(file.id)} onChange={() => toggleSelected(file.id)} aria-label={'انتخاب ' + file.name} /></label><span className="file-card-icon">▤</span><strong title={file.name}>{file.name}</strong><small>{formatBytes(file.sizeBytes)} · {scanText(file.scanState)}</small><div className="actions"><button className="btn small" onClick={() => void run(async () => { await api('/api/v1/files/' + file.id + '/favorite', { method: 'PUT', body: json({ enabled: true }) }); }, 'به علاقه‌مندی‌ها اضافه شد')}>★</button><button className="btn small" disabled={file.scanState !== 'clean' || !file.currentVersionId} onClick={() => void downloadVersion(file.currentVersionId ?? '')}>{t('دریافت')}</button>{canPreview(file.name) && <button className="btn small" disabled={file.scanState !== 'clean' || !file.currentVersionId} onClick={() => void previewVersion(file.currentVersionId ?? '')}>{t('پیش‌نمایش')}</button>}<button className="btn small" onClick={() => void run(async () => { await api('/api/v1/files/' + file.id + '/copy', { method: 'POST', body: json({ targetFolderId: folderId }) }); await loadBrowse(folderId); await refreshUsage(); }, 'یک کپی مستقل از فایل ساخته شد')}>{t('کپی')}</button><button className="btn small" onClick={() => void openVersions(file)}>{t('نسخه‌ها')}</button><button className="btn small" onClick={() => void openShares(file)}>{t('اشتراک')}</button></div></article>)}</div>}<div className="table-wrap" style={{ display: viewMode === 'list' ? 'block' : 'none' }}><table><thead><tr><th><span className="sr-only">{t("انتخاب")}</span></th><th>{t("نام")}</th><th>{t("حجم")}</th><th>{t("وضعیت امنیتی")}</th><th>{t('نسخه‌ها')}</th><th>{t("آخرین تغییر")}</th><th>{t("عملیات")}</th></tr></thead><tbody>
                {!searchResults && (browse?.folders ?? []).map((f) => <tr key={f.id}><td><input type="checkbox" disabled aria-label={t("پوشه")} /></td><td><button className="file-name" style={{ border: 0, background: 'none' }} onClick={() => void loadBrowse(f.id)}><span className="file-icon folder-icon">▰</span>{f.name}</button></td><td>—</td><td>—</td><td>—</td><td>—</td><td><div className="actions"><button className="btn small" onClick={() => void openFolderShares(f)}>{t("دسترسی")}</button><button className="btn small" onClick={() => void run(async () => { await api('/api/v1/folders/' + f.id + '/copy', { method: 'POST', body: json({ targetFolderId: folderId }) }); await loadBrowse(folderId); await refreshUsage(); }, 'کپی پوشه و محتویات آن ساخته شد')}>{t("کپی پوشه")}</button><button className="btn small" onClick={() => { const n = window.prompt('نام جدید پوشه:', f.name); if (n) void run(async () => { await api(`/api/v1/folders/${f.id}`, { method: 'PATCH', body: json({ name: n }) }); await loadBrowse(folderId); }); }}>{t('تغییر نام')}</button><button className="btn small danger" onClick={() => window.confirm('پوشه خالی حذف شود؟') && void run(async () => { await api(`/api/v1/folders/${f.id}`, { method: 'DELETE' }); await loadBrowse(folderId); })}>{t('حذف')}</button></div></td></tr>)}
                {pagedFiles.map((f) => <tr key={f.id} draggable onDragStart={(event) => { event.dataTransfer.setData('application/x-filehub-file', f.id); event.dataTransfer.effectAllowed = 'move'; }}><td><input type="checkbox" checked={selectedIds.includes(f.id)} onChange={() => toggleSelected(f.id)} aria-label={'انتخاب ' + f.name} /></td><td><div className="file-name"><span className="file-icon">▤</span>{f.name}</div></td><td>{formatBytes(f.sizeBytes)}</td><td><StatusBadge state={f.scanState} label={scanText(f.scanState)} /></td><td>{formatNum(f.versionCount)}</td><td>{formatDate(f.updatedAt)}</td><td><div className="actions"><button className="btn small" title={t("افزودن به علاقه‌مندی‌ها")} aria-label={'افزودن ' + f.name + ' به علاقه‌مندی‌ها'} onClick={() => void run(async () => { await api('/api/v1/files/' + f.id + '/favorite', { method: 'PUT', body: json({ enabled: true }) }); }, 'به علاقه‌مندی‌ها اضافه شد')}>★</button><button className="btn small" onClick={() => void downloadVersion(f.currentVersionId ?? '')} disabled={f.scanState !== 'clean' || !f.currentVersionId}>{t('دریافت')}</button>{canPreview(f.name) && <button className="btn small" disabled={f.scanState !== 'clean' || !f.currentVersionId} onClick={() => void previewVersion(f.currentVersionId ?? '')}>{t('پیش‌نمایش')}</button>}<button className="btn small" onClick={() => void run(async () => { await api('/api/v1/files/' + f.id + '/copy', { method: 'POST', body: json({ targetFolderId: folderId }) }); await loadBrowse(folderId); await refreshUsage(); }, 'یک کپی مستقل از فایل ساخته شد')}>{t('کپی')}</button><button className="btn small" onClick={() => void openVersions(f)}>{t('نسخه‌ها')}</button><button className="btn small" onClick={() => void openShares(f)}>{t('اشتراک')}</button><button className="btn small" onClick={() => { const n = window.prompt('نام جدید فایل:', f.name); if (n) void run(async () => { await api(`/api/v1/files/${f.id}`, { method: 'PATCH', body: json({ name: n }) }); await loadBrowse(folderId); }); }}>{t('تغییر نام')}</button><button className="btn small danger" onClick={() => window.confirm('فایل به سطل زباله منتقل شود؟') && void run(async () => { await api(`/api/v1/files/${f.id}`, { method: 'DELETE' }); await loadBrowse(folderId); await refreshUsage(); }, 'فایل به سطل زباله منتقل شد')}>{t('حذف')}</button></div></td></tr>)}
              </tbody></table><Pagination page={filePage} pageSize={20} total={visibleFiles.length} onPageChange={setFilePage} />{!browse || (!(searchResults ?? browse.files).length && (!browse.folders.length || !!searchResults)) ? <EmptyState title={t("هنوز فایلی در این پوشه نیست")} description="برای شروع، فایل‌ها را بکشید و اینجا رها کنید یا یک پوشه بسازید." /> : null}</div></div>
            </section>
          </div>
        </>}
        {section === 'access-requests' && <AccessRequestsPanel actor={{ id: user.id, role: user.role }} initialFileId={pendingAccessFileId} />}
        {section === 'shared' && <section className="panel"><div className="panel-head"><div><h3>{t('فایل‌های به‌اشتراک‌گذاشته‌شده با من')}</h3><div className="muted">{t("فقط فایل‌هایی نمایش داده می‌شوند که مدیر یا مالک، دسترسی مشاهده آن‌ها را صریحاً به شما داده باشد.")}</div></div><button className="btn" onClick={() => void loadSection('shared')}>{t('بروزرسانی')}</button></div><div className="table-wrap">{sharedFolders.length > 0 && <div className="upload-list"><strong>{t('پوشه‌های مشترک')}</strong>{sharedFolders.map((folder) => <div className="upload-row" key={folder.id}><div className="upload-row-head"><span>{folder.name}</span><button className="btn small" onClick={() => { setSection('files'); void loadBrowse(folder.id); }}>{t('باز کردن پوشه')}</button></div></div>)}</div>}<table><thead><tr><th>{t('نام فایل')}</th><th>{t("حجم")}</th><th>{t('وضعیت')}</th><th>{t('نسخه‌ها')}</th><th>{t("عملیات")}</th></tr></thead><tbody>{sharedFiles.map((f) => <tr key={f.id}><td>{f.name}</td><td>{formatBytes(f.sizeBytes)}</td><td><span className={`status ${scanClass(f.scanState)}`}>{scanText(f.scanState)}</span></td><td>{formatNum(f.versionCount)}</td><td><div className="actions"><button className="btn small" disabled={f.scanState !== 'clean' || !f.currentVersionId} onClick={() => void downloadVersion(f.currentVersionId ?? '')}>{t('دریافت')}</button><button className="btn small" onClick={() => void openVersions(f)}>{t('نسخه‌ها')}</button></div></td></tr>)}</tbody></table>{!sharedFiles.length && <div className="empty">{t("هنوز فایلی با شما به اشتراک گذاشته نشده است.")}</div>}</div></section>}
        {(section === 'favorites' || section === 'recent') && <section className="panel"><div className="panel-head"><h3>{section === 'favorites' ? 'فایل‌های موردعلاقه' : 'آخرین فایل‌های بازشده'}</h3><button className="btn" onClick={() => void loadSection(section)}>{t('بروزرسانی')}</button></div><div className="table-wrap"><table><thead><tr><th>{t('نام فایل')}</th><th>{t("حجم")}</th><th>{t('وضعیت اسکن')}</th><th>{t("عملیات")}</th></tr></thead><tbody>{(section === 'favorites' ? favoriteFiles : recentFiles).map((f) => <tr key={f.id}><td>{f.name}</td><td>{formatBytes(f.sizeBytes)}</td><td><StatusBadge state={f.scanState ?? 'unknown'} label={scanText(f.scanState ?? 'unknown')} /></td><td><div className="actions"><button className="btn small" onClick={() => void loadBrowse(f.folderId).then(() => setSection('files'))}>{t('باز کردن پوشه')}</button><button className="btn small" onClick={() => void run(async () => { await api('/api/v1/files/' + f.id + '/favorite', { method: 'PUT', body: json({ enabled: section !== 'favorites' }) }); await loadSection(section); }, section === 'favorites' ? 'از علاقه‌مندی‌ها حذف شد' : 'به علاقه‌مندی‌ها اضافه شد')}>{section === 'favorites' ? 'حذف از علاقه‌مندی' : 'افزودن به علاقه‌مندی'}</button></div></td></tr>)}</tbody></table>{!(section === 'favorites' ? favoriteFiles : recentFiles).length && <EmptyState title={section === 'favorites' ? 'هنوز فایلی ذخیره نشده' : 'هنوز فایلی باز نشده'} description="فایل‌های انتخاب‌شده در این بخش نمایش داده می‌شوند." />}</div></section>}
        {section === 'trash' && <section className="panel"><div className="panel-head"><h3>{t('فایل‌های حذف‌شده')}</h3><div className="actions"><button className="btn" disabled={!selectedTrashIds.length} onClick={restoreSelectedTrash}>{t('بازیابی انتخاب‌شده‌ها')} ({formatNum(selectedTrashIds.length)})</button><button className="btn danger" disabled={!selectedTrashIds.length} onClick={purgeSelectedTrash}>{t('حذف دائمی انتخاب‌شده‌ها')}</button><button className="btn" onClick={() => void loadTrash()}>{t('بروزرسانی')}</button></div></div><div className="table-wrap"><table><thead><tr><th><input type="checkbox" aria-label={t('انتخاب همه فایل‌های حذف‌شده')} checked={trash.length > 0 && selectedTrashIds.length === Math.min(trash.length, 100)} onChange={(e) => selectAllTrash(e.target.checked)} /></th><th>{t('نام فایل')}</th><th>{t("حجم")}</th><th>{t('تاریخ حذف')}</th><th>{t('حذف دائمی پس از')}</th><th>{t('محدودیت حذف')}</th><th>{t("عملیات")}</th></tr></thead><tbody>{trash.map((f) => <tr key={f.fileId}><td><input type="checkbox" checked={selectedTrashIds.includes(f.fileId)} aria-label={t('انتخاب') + ' ' + f.name} onChange={(e) => toggleTrashSelection(f.fileId, e.target.checked)} /></td><td>{f.name}</td><td>{formatBytes(f.sizeBytes)}</td><td>{formatDate(f.trashedAt)}</td><td>{f.purgeAfter !== undefined ? formatDate(f.purgeAfter) : '—'}</td><td>{f.purgeBlockedBy?.length ? f.purgeBlockedBy.map(trashBlockLabel).join('، ') : t('آماده برای حذف دائمی')}</td><td><div className="actions"><button className="btn small" onClick={() => void run(async () => { await api('/api/v1/trash/' + f.fileId + '/restore', { method: 'POST', body: '{}' }); await loadTrash(); }, 'فایل بازیابی شد')}>{t('بازیابی')}</button><button className="btn small danger" disabled={f.purgeEligible === false} title={f.purgeBlockedBy?.map(trashBlockLabel).join('، ')} onClick={() => purgeTrashItem(f)}>{t('حذف دائمی')}</button></div></td></tr>)}</tbody></table>{!trash.length && <div className="empty">{t('سطل زباله خالی است.')}</div>}</div></section>}
        {section === 'users' && isAdmin && <UsersAdmin actor={{ id: user.id, role: user.role }} onIssued={setIssued} />}
        {section === 'reports' && user.role !== 'user' && <ReportsDashboard />}
        {section === 'documents' && <DocumentManagementPanel files={browse?.files ?? []} canManage={user.role !== 'user'} actorId={user.id} />}
        {section === 'audit' && isAdmin && <section className="panel"><div className="panel-head"><h3>{t('رویدادهای ثبت‌شده')}</h3><button className="btn" onClick={() => void loadSection('audit')}>{t('بروزرسانی')}</button></div><div className="table-wrap"><table><thead><tr><th>{t('زمان')}</th><th>{t("عملیات")}</th><th>{t('بازیگر')}</th><th>{t('منبع')}</th><th>{t('نتیجه')}</th></tr></thead><tbody>{audit.map((a, i) => <tr key={a.id ?? i}><td>{formatDate(a.at)}</td><td>{a.action}</td><td>{a.actorId}</td><td>{a.resourceType ?? '—'} {a.resourceId ?? ''}</td><td>{a.outcome}</td></tr>)}</tbody></table>{!audit.length && <div className="empty">{t('رویدادی برای نمایش وجود ندارد.')}</div>}</div></section>}
        {section === 'quarantine' && isAdmin && <section className="panel"><div className="panel-head"><h3>{t('فایل‌های نیازمند بررسی امنیتی')}</h3><button className="btn" onClick={() => void loadSection('quarantine')}>{t('بروزرسانی')}</button></div><div className="table-wrap"><table><thead><tr><th>{t('نام فایل')}</th><th>{t('وضعیت')}</th><th>{t('علت')}</th><th>{t('شناسه نسخه')}</th></tr></thead><tbody>{quarantine.map((q) => <tr key={q.versionId}><td>{q.fileName}</td><td><span className={`status ${scanClass(q.scanState)}`}>{scanText(q.scanState)}</span></td><td>{q.rejectReason ?? '—'}</td><td>{q.versionId}</td></tr>)}</tbody></table>{!quarantine.length && <div className="empty">{t('موردی در قرنطینه وجود ندارد.')}</div>}</div></section>}
        <div className="muted" style={{ marginTop: 18 }}>{t("تمام عملیات از API اصلی انجام می‌شوند؛ وضعیت فایل تا پایان اسکن امنیتی قابل دریافت نیست.")}</div>
      </div>
    </main>
    {modal && <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setModal(null)}><Dialog title={modal === 'versions' ? `${locale === 'fa' ? 'نسخه‌های ' : 'Versions of '}${selectedFile?.name ?? ''}` : modal === 'shares' ? `${locale === 'fa' ? 'اشتراک‌گذاری ' : 'Sharing '}${selectedFile?.name ?? ''}` : modal === 'folder-shares' ? `${locale === 'fa' ? 'دسترسی پوشه ' : 'Folder access: '}${selectedFolder?.name ?? ''}` : 'تغییر گذرواژه'} onClose={() => setModal(null)}>
      <div className="modal-body">
        {modal === 'versions' && <><div className="actions" style={{ marginBottom: 12 }}><button className="btn small" disabled={!selectedVersionIds.length} onClick={downloadSelectedVersions}>{t('دریافت گروهی نسخه‌های انتخاب‌شده')} ({formatNum(selectedVersionIds.length)})</button><button className="btn small danger" disabled={!selectedVersionIds.some((id) => !versions.find((v) => v.id === id)?.current) || versionPurgeReason.trim().length < 5 || busy} onClick={purgeSelectedVersions}>{t('حذف نسخه‌های انتخاب‌شده')}</button><label className="field" style={{ minWidth: 220, flex: 1 }}>{t('دلیل حذف نسخه‌های تاریخی')}<input className="input" value={versionPurgeReason} maxLength={500} onChange={(e) => setVersionPurgeReason(e.target.value)} placeholder={t('حداقل ۵ نویسه؛ برای ثبت در گزارش حسابرسی')} /></label><span className="muted">{t('برای مقایسه دو نسخه و برای دریافت گروهی تا ۵۰ نسخه انتخاب کنید.')}</span></div><div className="table-wrap"><table><thead><tr><th>{t("انتخاب")}</th><th>{t("نسخه")}</th><th>{t("حجم")}</th><th>{t('وضعیت')}</th><th>{t("جاری")}</th><th>{t("عملیات")}</th></tr></thead><tbody>{versions.map((v) => <tr key={v.id}><td><input type="checkbox" checked={selectedVersionIds.includes(v.id)} disabled={!selectedVersionIds.includes(v.id) && selectedVersionIds.length >= 50} onChange={(e) => setSelectedVersionIds((old) => e.target.checked ? [...old, v.id] : old.filter((id) => id !== v.id))} aria-label={`انتخاب نسخه ${v.versionNo}`} /></td><td>نسخه {v.versionNo}</td><td>{formatBytes(v.sizeBytes)}</td><td>{scanText(v.scanState)}</td><td>{v.current ? 'بله' : 'خیر'}</td><td><div className="actions"><button className="btn small" disabled={v.scanState !== 'clean'} onClick={() => void downloadVersion(v.id)}>{t('دریافت')}</button>{!v.current && <button className="btn small" onClick={() => window.confirm('این نسخه به‌عنوان نسخه جدید بازیابی شود؟') && void run(async () => { await api(`/api/v1/files/${selectedFile?.id}/versions/${v.id}/restore`, { method: 'POST', body: '{}' }); setVersions(await api<Version[]>(`/api/v1/files/${selectedFile?.id}/versions`)); await loadBrowse(folderId); }, 'نسخه بازیابی شد')}>{t('بازیابی')}</button>}</div></td></tr>)}</tbody></table></div>{selectedVersionIds.length === 2 && <div className="panel" style={{ marginTop: 16, padding: 14 }}><strong>{t("مقایسه نسخه‌ها")}</strong><div className="form-grid" style={{ marginTop: 10 }}>{selectedVersionIds.map((id) => { const v = versions.find((item) => item.id === id); return v ? <div key={id}><b>نسخه {v.versionNo}</b><div className="muted">حجم: {formatBytes(v.sizeBytes)}</div><div className="muted">وضعیت: {scanText(v.scanState)}</div><div className="muted">ثبت: {formatDate(v.createdAt)}</div><div className="muted">شناسه: {v.id.slice(0, 8)}</div></div> : null; })}</div><button className="btn small" style={{ marginTop: 10 }} onClick={() => void run(async () => { const params = new URLSearchParams({ left: selectedVersionIds[0]!, right: selectedVersionIds[1]! }); setVersionDiff(await api<typeof versionDiff>(`/api/v1/files/${selectedFile?.id}/versions/compare?${params}`)); }, 'مقایسه محتوای متنی آماده شد')}>{t("مقایسه محتوای متنی")}</button><div className="muted" style={{ marginTop: 8 }}>{t("مقایسه محتوایی برای فایل‌های UTF-8 از نوع متن، CSV و JSON تا ۲۵۶ کیلوبایت برای هر نسخه پشتیبانی می‌شود.")}</div>{versionDiff && <pre className="version-diff" dir="auto">{versionDiff.diff}</pre>}</div>}{!versions.length && <div className="empty">{t("نسخه‌ای وجود ندارد.")}</div>}</>}
        {modal === 'shares' && <><div className="actions" style={{ marginBottom: 12 }}><button type="button" className="btn small" onClick={() => void navigator.clipboard.writeText(new URL('/?requestAccess=' + selectedFile?.id, window.location.origin).toString()).then(() => setNotice({ text: 'لینک درخواست دسترسی کپی شد؛ این لینک به‌تنهایی مجوزی ایجاد نمی‌کند.', kind: 'success' })).catch(() => setNotice({ text: 'کپی لینک انجام نشد؛ دسترسی Clipboard مرورگر را بررسی کنید.', kind: 'error' }))}>{t("کپی لینک درخواست دسترسی")}</button></div><form onSubmit={createShare}><div className="form-grid"><label className="field">{t("گیرنده اشتراک")}<select className="input" value={targetId} onChange={(e) => setTargetId(e.target.value)} required><option value="">{t("انتخاب کاربر")}</option>{targets.map((t) => <option key={t.id} value={t.id}>{t.kind === 'group' ? 'گروه: ' : ''}{t.firstName} {t.lastName} — {t.email}</option>)}</select></label><label className="field">{t("انقضا (اختیاری)")}<input className="input" type="datetime-local" value={shareExpiry} onChange={(e) => setShareExpiry(e.target.value)} /></label></div><div className="field" style={{ marginTop: 15 }}>{t("مجوزها")}<div className="toolbar">{['VIEW', 'DOWNLOAD', 'EDIT_METADATA', 'DELETE', 'MANAGE_VERSIONS'].map((p) => <label key={p} style={{ fontSize: 12 }}><input type="checkbox" checked={sharePermissions.includes(p)} onChange={(e) => setSharePermissions((old) => e.target.checked ? [...old, p] : old.filter((x) => x !== p))} /> {p}</label>)}</div></div><div className="modal-actions"><button className="btn primary" disabled={!targetId || !sharePermissions.length}>{t("ایجاد اشتراک")}</button></div></form><hr style={{ border: 0, borderTop: '1px solid var(--line)', margin: '20px 0' }} /><h4 style={{ fontSize: 13 }}>{t("اشتراک‌های فعال")}</h4>{shares.map((s) => <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '9px 0', borderBottom: '1px solid var(--line)', fontSize: 12 }}><span>{targets.find((t) => t.id === (s.principalType === 'group' ? 'group:' + s.principalId : s.principalId))?.firstName ?? s.principalId} · {s.permissions.join(', ')}</span><button className="btn small danger" onClick={() => void run(async () => { await api(`/api/v1/shares/${s.id}`, { method: 'DELETE' }); setShares(await api<Share[]>(`/api/v1/files/${selectedFile?.id}/shares`)); }, 'اشتراک لغو شد')}>{t("لغو")}</button></div>)}{!shares.length && <div className="muted">{t("اشتراک فعالی ثبت نشده است.")}</div>}
          <hr style={{ border: 0, borderTop: '1px solid var(--line)', margin: '20px 0' }} />
          <h4 style={{ fontSize: 13 }}>{t("لینک عمومی امن")}</h4>
          <form onSubmit={createPublicLink}>
            <div className="form-grid">
              <label className="field">{t("انقضای لینک")}<input className="input" type="datetime-local" required value={shareExpiry} onChange={(e) => setShareExpiry(e.target.value)} /></label>
              <label className="field">{t("رمز لینک (اختیاری؛ حداقل ۱۰ نویسه)")}<input className="input" type="password" minLength={10} maxLength={128} value={publicPassword} onChange={(e) => setPublicPassword(e.target.value)} /></label>
            </div>
            <div className="modal-actions"><button className="btn primary" disabled={!shareExpiry}>{t("ساخت لینک عمومی")}</button></div>
          </form>
          {createdPublicUrl && <div className="notice success" style={{ overflowWrap: 'anywhere' }}><div>{t("این لینک فقط یک بار نمایش داده می‌شود؛ آن را امن نگهداری کنید.")}</div><a href={createdPublicUrl} target="_blank" rel="noreferrer">{createdPublicUrl}</a><button type="button" className="btn small" onClick={() => void navigator.clipboard.writeText(createdPublicUrl)}>{t("کپی لینک")}</button></div>}
          {publicLinks.filter((link) => link.revokedAt === null).map((link) => <div key={link.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '9px 0', borderBottom: '1px solid var(--line)', fontSize: 12 }}><span>{t(link.passwordProtected ? "محافظت‌شده با رمز" : "بدون رمز")} · {formatDate(link.expiresAt)}</span><button className="btn small danger" onClick={() => void run(async () => { await api(`/api/v1/public-links/${link.id}`, { method: 'DELETE' }); setPublicLinks(await api<PublicShareLink[]>(`/api/v1/files/${selectedFile?.id}/public-links`)); }, 'لینک عمومی لغو شد')}>{t("لغو لینک")}</button></div>)}
        </>}
        {modal === 'folder-shares' && <><form onSubmit={createFolderShare}><div className="notice">{t("مجوزها برای تمام فایل‌های داخل این پوشه اعمال می‌شوند. مجوز بارگذاری به کاربر اجازه می‌دهد فایل جدید در این پوشه اضافه کند.")}</div><div className="form-grid"><label className="field">{t("گیرنده دسترسی")}<select className="input" value={targetId} onChange={(e) => setTargetId(e.target.value)} required><option value="">{t("انتخاب کاربر")}</option>{targets.map((t) => <option key={t.id} value={t.id}>{t.firstName} {t.lastName} — {t.email}</option>)}</select></label><label className="field">{t("انقضا (اختیاری)")}<input className="input" type="datetime-local" value={shareExpiry} onChange={(e) => setShareExpiry(e.target.value)} /></label></div><div className="field" style={{ marginTop: 15 }}>{t("مجوزها")}<div className="toolbar">{['VIEW', 'DOWNLOAD', 'UPLOAD', 'EDIT_METADATA', 'DELETE', 'MANAGE_VERSIONS'].map((p) => <label key={p} style={{ fontSize: 12 }}><input type="checkbox" checked={sharePermissions.includes(p)} onChange={(e) => setSharePermissions((old) => e.target.checked ? [...old, p] : old.filter((x) => x !== p))} /> {p}</label>)}</div></div><div className="modal-actions"><button className="btn primary" disabled={!targetId || !sharePermissions.length}>{t("ثبت دسترسی")}</button></div></form><hr style={{ border: 0, borderTop: '1px solid var(--line)', margin: '20px 0' }} /><h4 style={{ fontSize: 13 }}>{t("دسترسی‌های فعال")}</h4>{shares.map((s) => <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '9px 0', borderBottom: '1px solid var(--line)', fontSize: 12 }}><span>{targets.find((t) => t.id === (s.principalType === 'group' ? 'group:' + s.principalId : s.principalId))?.firstName ?? s.principalId} · {s.permissions.join(', ')}</span><button className="btn small danger" onClick={() => void run(async () => { await api(`/api/v1/shares/${s.id}`, { method: 'DELETE' }); setShares(await api<Share[]>(`/api/v1/folders/${selectedFolder?.id}/shares`)); }, 'دسترسی لغو شد')}>{t("لغو")}</button></div>)}{!shares.length && <div className="muted">{t("دسترسی فعالی ثبت نشده است.")}</div>}</>}
        {modal === 'password' && <form onSubmit={changePassword}><label className="field">{t("گذرواژه فعلی")}<PasswordInput name="currentPassword" required /></label><label className="field" style={{ marginTop: 12 }}>{t("گذرواژه جدید (حداقل ۱۲ نویسه)")}<PasswordInput name="newPassword" minLength={12} required /></label><div className="modal-actions"><button className="btn primary">{t("ذخیره گذرواژه جدید")}</button></div></form>}
      </div>
    </Dialog></div>}
    {issued && <IssuedPasswordDialog data={issued} onClose={() => setIssued(null)} />}
  </div>;
}


function AccessRequestsPanel({ actor, initialFileId = '' }: { actor: { id: string; role: string }; initialFileId?: string }) {
  const { locale } = useLocale();
  const t = (value: string) => translate(value, locale);
  const [requests, setRequests] = useState<AccessRequest[]>([]);
  const [fileId, setFileId] = useState(initialFileId);
  const [fileOptions, setFileOptions] = useState<FileItem[]>([]);
  const [reason, setReason] = useState('');
  const [permissions, setPermissions] = useState<string[]>(['VIEW', 'DOWNLOAD']);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState('');
  const load = async () => { setRequests(await api<AccessRequest[]>('/api/v1/access-requests')); };
  const loadTargets = async () => {
    const options = (await api<FileItem[]>('/api/v1/shared-files')).sort((a, b) => a.name.localeCompare(b.name, 'fa'));
    setFileOptions(options);
    setFileId((current) => initialFileId || (current && options.some((x) => x.id === current) ? current : options[0]?.id ?? ''));
  };
  useEffect(() => { if (initialFileId) setFileId(initialFileId); }, [initialFileId]);
  useEffect(() => { void Promise.all([load(), loadTargets()]).catch((e) => setError(e instanceof Error ? e.message : 'error')); }, []);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setWorking(true); setError(''); setNotice('');
    try {
      await api(`/api/v1/files/${encodeURIComponent(fileId.trim())}/access-requests`, { method: 'POST', body: json({ reason, permissions }) });
      setReason(''); setNotice(t("درخواست دسترسی برای بررسی ارسال شد.")); await Promise.all([load(), loadTargets()]);
    } catch (e) { setError(e instanceof Error ? e.message : 'error'); }
    finally { setWorking(false); }
  };
  const decide = async (id: string, approved: boolean) => {
    setWorking(true); setError('');
    try {
      await api(`/api/v1/access-requests/${id}/decision`, { method: 'POST', body: json({ approved }) });
      setNotice(t(approved ? "درخواست تأیید و دسترسی ایجاد شد." : "درخواست رد شد.")); await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'error'); }
    finally { setWorking(false); }
  };
  const fmt = (value: number) => new Intl.DateTimeFormat(locale === 'fa' ? 'fa-IR' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
  const incoming = requests.filter((r) => r.requesterId !== actor.id);
  const outgoing = requests.filter((r) => r.requesterId === actor.id);
  return (
    <section className="panel">
      <div className="panel-head"><div><h3>{t("درخواست‌های دسترسی")}</h3><div className="muted">{t("درخواست‌ها به مالک فایل یا مدیر مجاز ارسال می‌شوند و تصمیم‌ها در گزارش حسابرسی ثبت می‌شوند.")}</div></div><button className="btn" onClick={() => void load()}>{t("بروزرسانی")}</button></div>
      {error && <div className="notice error">{error}</div>}
      {notice && <div className="notice success">{notice}</div>}
      <form onSubmit={submit} style={{ padding: 16, borderBottom: '1px solid var(--line)' }}>
        <div className="form-grid">
          <label className="field">{t("انتخاب فایل")}<select className="input" required value={fileId} onChange={(e) => setFileId(e.target.value)}><option value="">{t("انتخاب فایل برای درخواست مجوز بیشتر")}</option>{fileId && !fileOptions.some((file) => file.id === fileId) && <option value={fileId}>{t("فایل از لینک درخواست دسترسی")}</option>}{fileOptions.map((file) => <option key={file.id} value={file.id}>{file.name}</option>)}</select></label>
          <label className="field">{t("دلیل درخواست")}<input className="input" required minLength={5} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        </div>
        <div className="toolbar" style={{ margin: '10px 0' }}>{['VIEW', 'DOWNLOAD'].map((p) => <label key={p}><input type="checkbox" checked={permissions.includes(p)} onChange={(e) => setPermissions((old) => e.target.checked ? [...old, p] : old.filter((x) => x !== p))} /> {p}</label>)}</div>
        <button className="btn primary" disabled={working || !fileId.trim() || reason.trim().length < 5 || !permissions.length}>{t("ارسال درخواست")}</button>{!fileOptions.length && <div className="muted">{t("برای درخواست مجوز بیشتر، ابتدا فایلی را از بخش اشتراک‌گذاری‌شده باز کنید؛ شناسه فایل دیگر لازم نیست وارد شود.")}</div>}
      </form>
      <div style={{ padding: 16 }}>
        <h4>{t("درخواست‌های دریافتی برای بررسی")}</h4>
        {incoming.map((r) => <div key={r.id} style={{ borderBottom: '1px solid var(--line)', padding: '12px 0' }}>
          <div><strong>{r.requesterId}</strong> · {r.fileId}</div><div className="muted">{r.reason} · {r.permissions.join(', ')} · {fmt(r.createdAt)}</div>
          {r.status === 'pending' && (actor.role !== 'user' || r.ownerId === actor.id) ? <div className="actions" style={{ marginTop: 8 }}><button className="btn small primary" disabled={working} onClick={() => void decide(r.id, true)}>{t("تأیید دسترسی")}</button><button className="btn small danger" disabled={working} onClick={() => void decide(r.id, false)}>{t("رد درخواست")}</button></div> : <span className="muted">{t(r.status)}</span>}
        </div>)}
        {!incoming.length && <div className="muted">{t("درخواست دریافتی وجود ندارد.")}</div>}
        <h4 style={{ marginTop: 22 }}>{t("درخواست‌های ارسال‌شده توسط من")}</h4>
        {outgoing.map((r) => <div key={r.id} style={{ borderBottom: '1px solid var(--line)', padding: '12px 0' }}><div>{r.fileId} · {r.permissions.join(', ')}</div><div className="muted">{r.reason} · {fmt(r.createdAt)} · {t(r.status)}</div></div>)}
        {!outgoing.length && <div className="muted">{t("درخواستی ارسال نکرده‌اید.")}</div>}
      </div>
    </section>
  );
}
