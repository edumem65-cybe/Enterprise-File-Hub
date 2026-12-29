'use client';

import { useEffect } from 'react';

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    // Keep diagnostics out of the browser console; the server-side error pipeline owns details.
    void error.digest;
  }, [error]);

  return (
    <main className="fh-state-page" dir="rtl">
      <section className="fh-state-card" role="alert" aria-labelledby="error-title">
        <span className="fh-state-symbol" aria-hidden="true">!</span>
        <p className="fh-state-eyebrow">خطای غیرمنتظره</p>
        <h1 id="error-title">انجام این درخواست ممکن نشد</h1>
        <p>اطلاعات شما حذف نشده است. می‌توانید دوباره تلاش کنید یا به صفحه اصلی برگردید.</p>
        <div className="fh-state-actions"><button className="fh-state-primary" onClick={() => reset()}>تلاش دوباره</button><a className="fh-state-secondary" href="/">بازگشت به سامانه</a></div>
      </section>
    </main>
  );
}
