'use client';

import { useState } from 'react';
import { api, json, ApiError } from '@/lib/api';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError(''); setMessage('');
    try {
      await api('/api/v1/auth/password-reset/request', { method: 'POST', body: json({ email }) });
      setMessage('اگر حساب فعالی با این ایمیل وجود داشته باشد، لینک بازیابی ارسال خواهد شد.');
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'password_recovery_unavailable'
        ? 'ارسال ایمیل بازیابی هنوز در تنظیمات سرور فعال نشده است.'
        : e instanceof Error ? e.message : 'خطا در ارسال درخواست');
    } finally { setBusy(false); }
  };
  return <main className="login-page"><form className="login-card" onSubmit={submit}>
    <div className="brand"><span className="brand-mark">▣</span> هاب فایل سازمانی</div>
    <h1>بازیابی گذرواژه</h1>
    <p className="muted">ایمیل سازمانی خود را وارد کنید. لینک یک‌بارمصرف تا ۳۰ دقیقه اعتبار دارد.</p>
    {message && <div className="notice success">{message}</div>}
    {error && <div className="notice error">{error}</div>}
    <label className="field">ایمیل سازمانی<input className="input" type="email" dir="ltr" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
    <button className="btn primary" disabled={busy}>{busy ? 'در حال ارسال…' : 'ارسال لینک بازیابی'}</button>
    <a className="muted" href="/">بازگشت به ورود</a>
  </form></main>;
}
