'use client';

import { useEffect, useState } from 'react';
import { api, json, ApiError } from '@/lib/api';
import { PasswordInput } from '@/components/password-input';

export default function ResetPasswordPage() {
  const [token, setToken] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { setToken(new URLSearchParams(window.location.search).get('token') ?? ''); }, []);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError(''); setMessage('');
    try {
      await api('/api/v1/auth/password-reset/complete', { method: 'POST', body: json({ token, newPassword: password }) });
      setMessage('گذرواژه با موفقیت تغییر کرد. اکنون می‌توانید وارد شوید.');
      setPassword('');
    } catch (e) {
      setError(e instanceof ApiError && e.code === 'invalid_reset_token'
        ? 'لینک بازیابی نامعتبر، منقضی یا قبلاً استفاده شده است.'
        : e instanceof ApiError && e.code === 'weak_password'
          ? 'گذرواژه باید حداقل ۱۲ نویسه داشته باشد و ساده یا تکراری نباشد.'
          : e instanceof Error ? e.message : 'خطا در تغییر گذرواژه');
    } finally { setBusy(false); }
  };
  return <main className="login-page"><form className="login-card" onSubmit={submit}>
    <div className="brand"><span className="brand-mark">▣</span> هاب فایل سازمانی</div>
    <h1>تنظیم گذرواژه جدید</h1>
    {!token && <div className="notice error">توکن بازیابی در نشانی صفحه وجود ندارد.</div>}
    {message && <div className="notice success">{message}</div>}
    {error && <div className="notice error">{error}</div>}
    {!message && <><label className="field">گذرواژه جدید<PasswordInput autoComplete="new-password" minLength={12} required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      <p className="muted">حداقل ۱۲ نویسه؛ از گذرواژه‌های رایج یا تکراری استفاده نکنید.</p>
      <button className="btn primary" disabled={busy || !token}>{busy ? 'در حال ذخیره…' : 'ذخیره گذرواژه جدید'}</button></>}
    <a className="muted" href="/">بازگشت به ورود</a>
  </form></main>;
}
