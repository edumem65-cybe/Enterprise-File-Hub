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

## مدیریت اسناد و گردش کار

| روش و مسیر | توضیح | دسترسی |
|---|---|---|
| `GET/POST /document-types`، `PATCH /document-types/:id` | فهرست، تعریف، ویرایش و غیرفعال‌سازی انواع سند، شماره‌گذاری و اعتبار پیش‌فرض | واردشده / مدیر |
| `GET/PUT /document-types/:id/metadata-definitions` | تعریف فیلدهای typed و گزینه‌های متادیتا | مدیر در واحد مجاز |
| `GET/POST /document-tags`، `PUT /document-tags/:id` | فهرست، تعریف و ویرایش برچسب سازمانی بدون از دست‌رفتن اتصال اسناد | واردشده / مدیر |
| `GET/PUT /files/:id/document` | مشاهده/ویرایش وضعیت چرخه عمر، متادیتا، تاریخ اعتبار و پیشنهاد AI برای مدیر | VIEW / EDIT_METADATA |
| `POST /files/:id/document/ai-suggestion/apply` | پذیرش صریح پیشنهاد دسته‌بندی AI؛ تغییر خودکار انجام نمی‌شود | EDIT_METADATA |
| `POST /files/:id/document/number` | تخصیص اتمیک شماره سند از sequence نوع سند | EDIT_METADATA |
| `PUT /files/:id/document/tags` | جایگزینی برچسب‌های سند | EDIT_METADATA |
| `POST /files/:id/document/comments` | ثبت نظر و رویداد گردش کار | VIEW |
| `POST /files/:id/reviews` | ارسال نسخه جاری و pin کردن همان version برای گردش چندمرحله‌ای | EDIT_METADATA |
| `GET /files/:id/reviews` | تاریخچه گردش؛ بررسی‌کننده فقط گردش‌های تخصیص‌یافته را می‌بیند | VIEW یا reviewer تخصیص‌یافته |
| `GET /reviews/inbox` | کارتابل بررسی‌کننده برای مرحله جاری | reviewer تخصیص‌یافته |
| `GET /document-reviewers` | فهرست محدود مدیر/بررسی‌کننده‌های مجاز برای ارجاع | واردشده |
| `POST /versions/:versionId/preview-url` | پیش‌نمایش نسخه؛ بررسی‌کننده فقط نسخه‌ای را می‌بیند که در مرحله جاری به او تخصیص یافته است | DOWNLOAD یا reviewer جاری |
| `POST /reviews/:reviewId/decision` | تأیید/رد مرحله جاری؛ تصمیم خارج از نوبت رد می‌شود | reviewer تخصیص‌یافته |
| `POST /reviews/:reviewId/reassign` | ارجاع مرحله جاری به بررسی‌کننده دیگر در واحد مجاز | مدیر در scope |
| `GET /document-expiry?days=30` | فهرست اسناد نزدیک به انقضا در محدوده مجاز | مدیر در scope |

گردش تأیید به نسخه‌ی دقیق فایل متصل است. با تغییر نسخه‌ی جاری، گردش قبلی خودکار لغو و رویداد آن ثبت می‌شود. رویدادهای گردش کار append-only هستند. آرشیو از حذف فیزیکی جداست و Legal Hold/Retention همچنان کنترل‌های قوی‌تر حذف باقی می‌مانند.

## جست‌وجوی پیشرفته و هوشمندی اسناد

| روش و مسیر | توضیح | دسترسی |
|---|---|---|
| `GET /search/documents?q=&typeId=&status=&tagId=&ownerId=&orgUnitId=&from=&to=&metadataKey=&metadataValue=` | جست‌وجوی نام، متادیتای قابل جست‌وجو و متن استخراج‌شده با فیلترهای ترکیبی و فیلتر typed metadata | فقط فایل‌های قابل مشاهده |
| `GET/POST /saved-searches` | فهرست و ذخیره فیلترها؛ اشتراک فقط در همان واحد سازمانی | واردشده / مدیر برای اشتراک |
| `GET /files/:id/related` | پیشنهاد اسناد با نوع یا برچسب مشترک، پس از بررسی دسترسی | VIEW |

استخراج متن در worker صف‌دار و lease-based انجام می‌شود. دسته‌بندی AI فقط با تنظیم هم‌زمان `DOCUMENT_AI_API_URL`، `DOCUMENT_AI_API_KEY` و `DOCUMENT_AI_MODEL` فعال می‌شود؛ متن استخراج‌شده (حداکثر ۱۲هزار نویسه) و کاتالوگ انواع سند به سرویس OpenAI-compatible پیکربندی‌شده ارسال می‌شوند. نتیجه فقط پیشنهاد است، مدیر باید آن را صریحاً بپذیرد و سیستم هرگز به‌صورت خودکار نوع سند یا مجوزها را تغییر نمی‌دهد. نسخه‌های غیرجاری وارد نمایه نمی‌شوند. سرویس خصوصی Apache Tika برای PDF و Office استفاده می‌شود؛ تصویرخوانی OCR برای PDFهای اسکن‌شده از Tesseract در image کامل Tika فعال شده است. تا زمانی که `DOCUMENT_EXTRACTOR_URL` تنظیم نشده باشد، jobها در صف باقی می‌مانند و جست‌وجوی نام/متادیتا همچنان در دسترس است. فایل‌های بزرگ‌تر از ۵۰ MiB در این مسیر extraction پشتیبانی نمی‌شوند.

## گزارش‌های مدیریتی

| روش و مسیر | توضیح | دسترسی |
|---|---|---|
| `GET /admin/reports?from=&to=&orgUnitId=` | شاخص‌های عملیاتی، فعالیت، نوع سند و واحد سازمانی در بازه زمانی | مدیر در scope |
| `GET /admin/reports/export?format=xls` | خروجی سازگار با Excel در قالب SpreadsheetML | مدیر در scope |
| `GET /admin/reports/export?format=pdf` | PDF گزارش با استفاده از Gotenberg/Chromium | مدیر در scope؛ نیازمند OFFICE_RENDERER_URL |
| `GET /admin/reports/overview` | شاخص‌های تجمیعی کل سامانه | فقط مدیر ارشد |

گزارش‌ها در سمت سرور و با محدودیت مالک/واحد سازمانی محاسبه می‌شوند. بازه‌ی مجاز حداکثر ۳۶۶ روز است. خروجی‌ها از همان فیلترهای گزارش استفاده می‌کنند. شاخص‌های فعالیت بر اساس رویدادهای Audit موجود محاسبه می‌شوند؛ رویدادهایی که نسخه‌های قبلی برنامه ثبت نکرده‌اند، به‌صورت تاریخی قابل بازسازی نیستند.

## Health و metrics

- `GET /health/live`
- `GET /health/ready`
- `GET /metrics`

## محدودیت‌های باقی‌مانده API

مدیریت مستقل Legal Hold و Retention برای اسناد در سطح پرونده‌ی کامل، حذف/نسخه‌بندی تعریف‌های متادیتا، OCR برای تصاویر مستقل خارج از PDF، جست‌وجوی semantic مبتنی بر embedding و طبقه‌بندی AI، و گزارش‌های حسابداری/مالی پیشرفته هنوز توسعه‌ی جداگانه می‌خواهند. وجود جداول پایه به معنی تکمیل این قابلیت‌ها نیست.
