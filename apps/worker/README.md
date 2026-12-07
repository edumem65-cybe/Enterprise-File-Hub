# apps/worker

Worker مستقل هنوز پیاده‌سازی نشده است.

در وضعیت فعلی، jobهای اسکن و maintenance داخل process نقش file-store در `apps/api` اجرا می‌شوند و صف اسکن از PostgreSQL outbox با lease استفاده می‌کند. Redis/BullMQ در مسیر اجرایی فعلی استفاده نمی‌شود.

تفکیک Worker مستقل و انتقال صف به BullMQ در صورت نیاز عملیاتی، کار آینده است.
