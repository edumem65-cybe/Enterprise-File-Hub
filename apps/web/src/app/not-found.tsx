import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="fh-state-page" dir="rtl">
      <section className="fh-state-card" aria-labelledby="not-found-title">
        <span className="fh-state-code" aria-hidden="true">404</span>
        <p className="fh-state-eyebrow">صفحه پیدا نشد</p>
        <h1 id="not-found-title">این مسیر در دسترس نیست</h1>
        <p>ممکن است نشانی تغییر کرده باشد یا صفحه دیگر وجود نداشته باشد.</p>
        <div className="fh-state-actions"><Link className="fh-state-primary" href="/">بازگشت به سامانه</Link><button className="fh-state-secondary" onClick={() => history.back()}>صفحه قبل</button></div>
      </section>
    </main>
  );
}
