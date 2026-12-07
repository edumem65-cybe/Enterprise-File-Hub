# معماری — وضعیت اجرایی فعلی

این سند معماری موجود در کد را توصیف می‌کند؛ طرح‌های آینده جداگانه مشخص شده‌اند.

## اجزای اجراشده

| جزء | وضعیت و نقش |
|---|---|
| API | سرور HTTP سفارشی Node.js + TypeScript و Router داخلی؛ ماژول‌های Auth، Users، Files، Upload، Download، Audit و Admin |
| PostgreSQL | منبع حقیقت متادیتا، نشست‌ها، quota، ACL، اشتراک، Audit و outbox |
| Storage | فایل‌سیستم محلی روی mount مشترک؛ مرحله‌های incoming، quarantine و blobs |
| Scanner | اتصال ClamAV از طریق پروتکل clamd |
| Background jobs | حلقه‌های maintenance داخل process نقش file-store؛ claim از outbox PostgreSQL با lease |
| Web | پوشه‌ی Next.js فعلاً فقط مستندات دارد؛ UI هنوز پیاده‌سازی نشده |
| Worker مستقل | پوشه‌ی apps/worker فعلاً فقط README دارد؛ Worker جداگانه اجرا نمی‌شود |
| Redis/BullMQ | در Compose توسعه سرویس Redis تعریف شده، اما صف اجرایی فعلی از outbox دیتابیس استفاده می‌کند و BullMQ در مسیر اجرا نیست |

## Storage

```
STORAGE_ROOT/
  incoming/
  quarantine/
  blobs/ab/cd/<blob_key>
```

هر سه stage باید روی یک filesystem باشند تا promote با rename اتمیک انجام شود. نام فایل کاربر هرگز در مسیر فیزیکی استفاده نمی‌شود. فایل‌ها با blob key تصادفی ذخیره می‌شوند.

## چرخه آپلود و اسکن

1. ایجاد نشست tus و رزرو quota در دیتابیس.
2. دریافت قطعه‌ها با کنترل مالکیت، offset، اندازه و checksum.
3. محاسبه SHA-256 کامل، تشخیص MIME از امضای محتوا و اعمال سیاست فایل.
4. انتقال به quarantine و درج file version با scan state برابر quarantined.
5. ثبت job در outbox PostgreSQL و جدول scan_jobs.
6. Worker داخلی با `FOR UPDATE SKIP LOCKED` job را claim می‌کند و lease می‌گیرد.
7. بررسی دوباره hash و اندازه، بررسی محدودشده‌ی ZIP/GZIP بدون استخراج، سپس اسکن ClamAV.
8. فقط نتیجه Clean به blobs منتقل و current_version_id به‌روزرسانی می‌شود؛ نسخه‌های دیگر قابل دانلود نیستند.
9. خطاها retry می‌شوند و پس از سقف تلاش fail-closed می‌شوند.

## صف و بازیابی

outbox ستون‌های lease، attempts و processed_at دارد. اگر process هنگام اسکن از کار بیفتد، job پس از انقضای lease دوباره قابل claim است. وضعیت scan_jobs برای هر version ثبت می‌شود. این صف PostgreSQL-backed است و به Redis متکی نیست.

## امنیت و نگهداری

- مجوزها در service layer اعمال می‌شوند؛ default deny.
- نشست‌ها در PostgreSQL ذخیره می‌شوند؛ فقط hash توکن نشست نگهداری می‌شود.
- Audit در دیتابیس append-only است.
- فایل آلوده/نامعتبر در quarantine باقی می‌ماند و دانلود آن مسدود است.
- Legal Hold در جدول files ذخیره می‌شود و trigger دیتابیس حذف فایل/نسخه‌ی تحت hold را منع می‌کند.
- immutable_until از حذف نسخه تا پایان موعد جلوگیری می‌کند.
- سیاست نگهداری برای Trash و نسخه‌های قدیمی قابل تنظیم است؛ نسخه جاری و حداقل تعداد نسخه‌ها حفظ می‌شوند.
- حذف blob پس از حذف ردیف‌ها انجام می‌شود؛ jobهای cleanup و reconcile باید برای محیط عملیاتی مانیتور شوند.

## محدودیت‌ها و کارهای آینده

UI واقعی، Worker مستقل، صف Redis/BullMQ، ACL management API، مدیریت گروه‌ها، preview/thumbnail، content search، backup/PITR خودکار و deployment production هنوز تحویل نشده‌اند.
