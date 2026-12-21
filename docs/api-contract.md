# قرارداد API — وضعیت پیاده‌سازی فعلی

پیشوند API برابر `/api/v1` است. خطاها با `application/problem+json` و فیلد پایدار `code` برگردانده می‌شوند. اندازه‌ها و quotaهای bigint در JSON به شکل رشته ارسال می‌شوند. مسیرهای تغییردهنده‌ی وضعیت به نشست معتبر و CSRF token نیاز دارند.

## احراز هویت و کاربران

| روش و مسیر | توضیح | دسترسی |
|---|---|---|
| `POST /auth/login` | ورود محلی | عمومی، rate-limited |
| `POST /auth/logout` | ابطال نشست فعلی | واردشده |
| `GET /auth/me` | کاربر، quota و CSRF token | واردشده |
| `POST /auth/change-password` | تغییر رمز | واردشده |
| `GET/POST /users` | فهرست محدوده‌ی مجاز و ایجاد کاربر | مدیر |
| `POST /users/import` | ورود CSV | مدیر |
| `PATCH /users/:id/limits` | سهمیه و حداکثر تعداد فایل | مدیر در محدوده |
| `POST /users/:id/disable`، `/enable`، `/reset-password` | مدیریت وضعیت و رمز | مدیر در محدوده |
| `GET/POST /org-units` | فهرست و ایجاد واحد سازمانی | مدیر؛ ایجاد طبق سیاست مدیر ارشد |
| `GET/PUT /quota-profiles` | پروفایل‌های quota | مدیر |
| `GET /share-targets` | فهرست گیرندگان مجاز اشتراک | واردشده |

## پوشه و فایل

| روش و مسیر | توضیح |
|---|---|
| `GET /folders`، `GET /folders/:id` | مرور پوشه‌ها، breadcrumb و فایل‌ها |
| `POST /folders`، `PATCH /folders/:id`، `DELETE /folders/:id` | ایجاد، تغییر نام/انتقال و حذف پوشه خالی |
| `GET /files/search?q=` | جست‌وجوی نام فایل در محدوده مجاز |
| `PATCH /files/:id`، `DELETE /files/:id` | تغییر نام و انتقال به Trash |
| `GET /files/:id/versions` | تاریخچه نسخه‌ها |
| `POST /files/:id/versions/:versionId/restore` | بازیابی به شکل نسخه‌ی جدید |
| `POST /versions/:versionId/download-url` | صدور URL کوتاه‌عمر پس از بررسی مجوز |
| `GET /trash`، `POST /trash/:id/restore` | مشاهده و بازیابی Trash |
| `DELETE /trash/:id`، `POST /trash/:id/purge` | حذف دائمی؛ برای سیاست admin-only دلیل صریح لازم است |

## آپلود و دانلود

- پروتکل tus روی `/files-upload` و `/files-upload/:id` پیاده شده است: `OPTIONS`، `POST`، `HEAD`، `PATCH` و `DELETE`.
- وضعیت نشست‌ها: `GET /uploads` و `GET /uploads/:id`.
- دانلود واقعی: `GET /files-download/:token`. توکن کوتاه‌عمر است و فقط برای نسخه‌ی Clean صادر می‌شود.

## اشتراک، امنیت و نگهداری

| روش و مسیر | توضیح | دسترسی |
|---|---|---|
| `GET/POST /files/:id/shares` | فهرست و ایجاد اشتراک | SHARE |
| `DELETE /shares/:id` | لغو اشتراک | مالک/مدیر مجاز |
| `GET /audit` | رویدادهای Audit در محدوده دید | مدیر |
| `GET /quarantine` | متادیتای فایل‌های قرنطینه/درحال‌اسکن/ردشده/ناموفق | مدیر |
| `POST /quarantine/:versionId/purge` | حذف یک نسخه‌ی ردشده/ناموفق با دلیل؛ نسخه Clean جاری حفظ می‌شود | مدیر ارشد |
| `POST /files/:id/legal-hold` | فعال‌سازی Legal Hold با دلیل | مدیر ارشد |
| `DELETE /files/:id/legal-hold` | آزادسازی Legal Hold با دلیل | مدیر ارشد |
| `PATCH /versions/:versionId/immutability` | تعیین/آزادسازی مهلت immutable با دلیل | مدیر ارشد |
| `PATCH /files/:id/retention-policy` | تخصیص سیاست نگهداری | مدیر ارشد |
| `GET/PUT /retention-policies` | مشاهده و ذخیره سیاست‌ها | مدیر ارشد |

## گزارش‌های مدیریتی

| روش و مسیر | توضیح | دسترسی |
|---|---|---|
| `GET /admin/reports/overview` | شاخص‌های عملیاتی تجمیعی (کاربران/فایل‌های فعال، فضای مصرفی، آپلودها و وضعیت اسکن) | مدیر ارشد سازمان |

این endpoint عمداً فقط به `super_admin` اجازه می‌دهد، چون metrics فعلی تجمیعی و سراسری‌اند. گزارش‌های بازه‌ای، تفکیک واحد سازمانی، فعالیت دانلود/اشتراک، گردش تأیید و خروجی Excel/PDF هنوز تکمیل نشده‌اند.

## Health و metrics

- `GET /health/live`
- `GET /health/ready`
- `GET /metrics`

## مواردی که هنوز API ندارند

مدیریت ACL پوشه از API، مدیریت گروه‌ها، مشاهده جزئیات کامل کاربر، ویرایش مشخصات کاربر، تنظیمات عمومی سیستم، API مستقل مدیریت Worker و داشبورد مدیریتی هنوز پیاده‌سازی نشده‌اند. وجود جدول یا منطق داخلی به معنی وجود endpoint عمومی نیست.
