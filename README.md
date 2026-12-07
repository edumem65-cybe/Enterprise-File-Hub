# Enterprise File Hub

سامانه آپلود و مدیریت فایل سازمانی: آپلود قابل ادامه (tus)، قرنطینه و اسکن امنیتی، کنترل دسترسی سازمانی، نسخه‌بندی، اشتراک‌گذاری، Audit و نگهداری کنترل‌شده.

> **وضعیت:** هسته Backend در `main` ادغام شده است. مرحله تثبیت Backend با CI موفق تکمیل شده؛ تکمیل امنیت، MIME/Archive scanning، Legal Hold و retention روی شاخه `phase-2-security-retention` در حال انجام است. رابط کاربری و استقرار Production هنوز آماده نیستند.

## ساختار مخزن

| مسیر | وضعیت |
|---|---|
| `apps/api` | Node.js + TypeScript، HTTP server/Router داخلی، Auth، مدیریت کاربران، فایل، tus، دانلود، اسکن، Audit و retention |
| `apps/web` | رابط Next.js برنامه‌ریزی شده؛ UI هنوز ساخته نشده |
| `apps/worker` | Worker مستقل برنامه‌ریزی شده؛ فعلاً jobها در API و outbox PostgreSQL اجرا می‌شوند |
| `packages/contracts` | قراردادهای مشترک |
| `infra/compose` | Docker Compose توسعه |
| `docs` | معماری واقعی، API contract، ADR، عملیات و نقشه راه |

## شروع محیط توسعه

1. `.env.example` را به `.env` کپی کنید و placeholderها را تنظیم کنید؛ فایل `.env` را commit نکنید.
2. سرویس‌های توسعه را با `pnpm compose:up` اجرا کنید.
3. برای توقف از `pnpm compose:down` استفاده کنید.

Compose توسعه PostgreSQL، Redis و ClamAV را فراهم می‌کند. **صف اسکن فعلی از outbox در PostgreSQL استفاده می‌کند؛ Redis/BullMQ هنوز در مسیر اجرایی نیست.**

## مستندات

- [معماری و چرخه فایل](docs/architecture.md)
- [قرارداد API پیاده‌سازی‌شده](docs/api-contract.md)
- [عملیات، امنیت، Backup و بازیابی](docs/operations.md)
- [ADRها](docs/adr/)
- [نقشه راه و معیار خروج هر فاز](docs/roadmap.md)
- [پرسش‌های باز](docs/open-questions.md)

## اصول امنیتی

- مجوزها و سیاست‌ها در Backend اعمال می‌شوند؛ UI مرجع امنیتی نیست.
- هیچ secret، رمز یا توکن خامی در Git قرار نمی‌گیرد.
- فایل تا نتیجه‌ی اسکن Clean قابل دانلود نیست؛ خطاهای اسکن fail-closed هستند.
- Audit append-only است.
- Legal Hold و immutable retention مانع حذف فایل/نسخه‌ی محافظت‌شده می‌شوند.
- تغییرات Production باید همراه با backup، آزمون بازیابی و برنامه بازگشت انجام شوند.
