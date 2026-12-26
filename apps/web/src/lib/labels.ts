// Human-facing Persian labels for system codes. Anything not listed falls back to a safe generic label,
// so a new backend code never shows up raw to a user.

export type AuditCategory = 'access' | 'files' | 'sharing' | 'admin' | 'system';

export const AUDIT_ACTIONS: Record<string, { label: string; verb: string; category: AuditCategory }> = {
  'login': { label: 'ورود به سامانه', verb: 'وارد سامانه شد', category: 'access' },
  'login.failed': { label: 'تلاش ناموفق ورود', verb: 'تلاش ناموفق برای ورود داشت', category: 'access' },
  'logout': { label: 'خروج از سامانه', verb: 'از سامانه خارج شد', category: 'access' },
  'password.change': { label: 'تغییر گذرواژه', verb: 'گذرواژه‌ی خود را تغییر داد', category: 'access' },
  'password.reset': { label: 'بازنشانی گذرواژه', verb: 'گذرواژه‌ی کاربری را بازنشانی کرد', category: 'access' },
  'session.revoke': { label: 'بستن یک نشست', verb: 'یک نشست فعال را بست', category: 'access' },
  'session.revoke_others': { label: 'خروج از دستگاه‌های دیگر', verb: 'از دستگاه‌های دیگر خارج شد', category: 'access' },

  'upload.start': { label: 'شروع بارگذاری', verb: 'بارگذاری فایلی را آغاز کرد', category: 'files' },
  'upload.finalize': { label: 'پایان بارگذاری', verb: 'بارگذاری فایلی را کامل کرد', category: 'files' },
  'scan.clean': { label: 'تأیید امنیتی فایل', verb: 'فایلی را سالم تشخیص داد', category: 'files' },
  'scan.infected': { label: 'شناسایی آلودگی', verb: 'فایل آلوده‌ای را شناسایی کرد', category: 'files' },
  'file.rename': { label: 'تغییر نام فایل', verb: 'نام فایلی را تغییر داد', category: 'files' },
  'file.trash': { label: 'انتقال به سطل زباله', verb: 'فایلی را به سطل زباله برد', category: 'files' },
  'file.restore': { label: 'بازیابی فایل', verb: 'فایلی را از سطل زباله بازیابی کرد', category: 'files' },
  'file.purge': { label: 'حذف دائمی فایل', verb: 'فایلی را برای همیشه حذف کرد', category: 'files' },
  'file.copy': { label: 'کپی فایل', verb: 'یک کپی از فایلی ساخت', category: 'files' },
  'file.favorite': { label: 'افزودن به علاقه‌مندی', verb: 'فایلی را به علاقه‌مندی‌ها افزود', category: 'files' },
  'version.restore': { label: 'بازیابی نسخه', verb: 'نسخه‌ای قبلی از فایل را بازیابی کرد', category: 'files' },
  'folder.create': { label: 'ساخت پوشه', verb: 'پوشه‌ای ساخت', category: 'files' },
  'folder.rename': { label: 'تغییر نام پوشه', verb: 'نام پوشه‌ای را تغییر داد', category: 'files' },
  'folder.move': { label: 'جابه‌جایی پوشه', verb: 'پوشه‌ای را جابه‌جا کرد', category: 'files' },
  'folder.delete': { label: 'حذف پوشه', verb: 'پوشه‌ای را حذف کرد', category: 'files' },
  'folder.copy': { label: 'کپی پوشه', verb: 'پوشه‌ای را کپی کرد', category: 'files' },

  'share.create': { label: 'اشتراک‌گذاری', verb: 'فایلی را با کاربری به اشتراک گذاشت', category: 'sharing' },
  'share.revoke': { label: 'لغو اشتراک', verb: 'اشتراک فایلی را لغو کرد', category: 'sharing' },
  'public_link.create': { label: 'ساخت لینک عمومی', verb: 'لینک عمومی برای فایلی ساخت', category: 'sharing' },
  'public_link.revoke': { label: 'لغو لینک عمومی', verb: 'لینک عمومی فایلی را لغو کرد', category: 'sharing' },
  'access_request.decide': { label: 'تصمیم درباره‌ی درخواست دسترسی', verb: 'درباره‌ی یک درخواست دسترسی تصمیم گرفت', category: 'sharing' },

  'user.create': { label: 'ساخت کاربر', verb: 'کاربر جدیدی ساخت', category: 'admin' },
  'user.update': { label: 'ویرایش کاربر', verb: 'اطلاعات کاربری را ویرایش کرد', category: 'admin' },
  'user.disable': { label: 'غیرفعال‌سازی کاربر', verb: 'کاربری را غیرفعال کرد', category: 'admin' },
  'user.enable': { label: 'فعال‌سازی کاربر', verb: 'کاربری را دوباره فعال کرد', category: 'admin' },
  'quota.update': { label: 'تغییر سهمیه', verb: 'سهمیه‌ی کاربری را تغییر داد', category: 'admin' },
  'legal_hold.set': { label: 'نگهداری قانونی', verb: 'نگهداری قانونی برای فایلی فعال کرد', category: 'admin' },
  'retention.update': { label: 'سیاست نگهداری', verb: 'سیاست نگهداری را تغییر داد', category: 'admin' },
  'report.export.xls': { label: 'خروجی گزارش', verb: 'گزارش را خروجی گرفت', category: 'admin' },
  'admin_content_access': { label: 'دسترسی مدیریتی به محتوا', verb: 'به محتوای یک کاربر دسترسی مدیریتی داشت', category: 'admin' },

  'audit.verify': { label: 'بررسی زنجیره‌ی حسابرسی', verb: 'سلامت گزارش رویدادها را بررسی کرد', category: 'system' },
  'quarantine.purge': { label: 'حذف نسخه‌ی قرنطینه', verb: 'نسخه‌ی قرنطینه‌شده‌ای را حذف کرد', category: 'system' },
};

export const CATEGORY_LABEL: Record<AuditCategory | 'all', string> = {
  all: 'همه‌ی رویدادها',
  access: 'ورود و نشست',
  files: 'فایل و پوشه',
  sharing: 'اشتراک‌گذاری',
  admin: 'مدیریت',
  system: 'سامانه',
};

export const OUTCOME_LABEL: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' }> = {
  success: { label: 'انجام شد', tone: 'ok' },
  denied: { label: 'رد شد', tone: 'bad' },
  error: { label: 'خطا', tone: 'bad' },
  pending: { label: 'در انتظار', tone: 'warn' },
};

export const SCAN_LABEL: Record<string, string> = {
  clean: 'سالم',
  queued: 'در صف بررسی',
  scanning: 'در حال بررسی',
  rejected: 'رد شده',
  failed: 'خطای بررسی',
  skipped_limit: 'نیازمند بررسی',
  unknown: 'نامشخص',
};

export const RESOURCE_LABEL: Record<string, string> = {
  file: 'فایل',
  folder: 'پوشه',
  version: 'نسخه',
  upload: 'بارگذاری',
  user: 'کاربر',
  session: 'نشست',
  share: 'اشتراک',
  report: 'گزارش',
};

export function actionInfo(code: string): { label: string; verb: string; category: AuditCategory } {
  return AUDIT_ACTIONS[code] ?? { label: 'رویداد سامانه', verb: 'رویدادی در سامانه ثبت کرد', category: 'system' };
}

// Short, copyable form of an identifier (never the full UUID in the main view).
export function shortId(id: string | null | undefined): string {
  if (!id) return '—';
  return id.length > 8 ? id.slice(0, 8) : id;
}

export function timeAgo(at: number, now: number = Date.now()): string {
  const diff = Math.max(0, now - at);
  const min = Math.floor(diff / 60_000);
  if (min < 1) return 'هم‌اکنون';
  if (min < 60) return `${min} دقیقه پیش`;
  const hour = Math.floor(min / 60);
  if (hour < 24) return `${hour} ساعت پیش`;
  const day = Math.floor(hour / 24);
  if (day < 7) return `${day} روز پیش`;
  return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium' }).format(new Date(at));
}

export function dayGroup(at: number, now: number = Date.now()): string {
  const d = new Date(at);
  const n = new Date(now);
  const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(d, n)) return 'امروز';
  const yesterday = new Date(now - 86_400_000);
  if (sameDay(d, yesterday)) return 'دیروز';
  return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'full' }).format(d);
}
