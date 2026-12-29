export default function Loading() {
  return (
    <main className="fh-loading-page" aria-busy="true" aria-live="polite" dir="rtl">
      <span className="fh-loading-label">در حال آماده‌سازی فضای کاری…</span>
      <div className="fh-loading-header"><i /><i /><i /></div>
      <div className="fh-loading-grid"><i /><i /><i /></div>
      <div className="fh-loading-panel"><i /><i /><i /><i /></div>
    </main>
  );
}
