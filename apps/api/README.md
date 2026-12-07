# apps/api

API فعلی با Node.js و TypeScript، HTTP server و Router داخلی اجرا می‌شود؛ هنوز NestJS استفاده نشده است.

قابلیت‌های پیاده‌سازی‌شده:
- Auth، نشست، CSRF و rate limiting
- مدیریت کاربران، سازمان و quota
- پوشه، فایل، ACL evaluation و اشتراک
- tus upload، checksum، MIME detection و download token
- PostgreSQL repository و migrationها
- ClamAV scan، ZIP/GZIP archive inspection
- PostgreSQL outbox با lease برای scan jobs
- Audit append-only، quarantine، Legal Hold و retention

Background maintenance فعلاً در همان process نقش file-store اجرا می‌شود. فرانت‌اند و Worker مستقل هنوز تکمیل نشده‌اند.
