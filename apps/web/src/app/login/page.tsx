'use client';

import { useState, type FormEvent } from 'react';
import { api, ApiError, json, setCsrfToken } from '@/lib/api';
import { PasswordInput } from '@/components/password-input';
import './login.css';

// Sign-in page in the new design. Same API as the main screen; on success the browser goes to the file manager.
type LoginResult = { user: { id: string; role: string }; usage: unknown; csrfToken: string };

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!email.trim() || !password) { setError('ایمیل و گذرواژه را وارد کنید.'); return; }
    setBusy(true); setError('');
    try {
      const result = await api<LoginResult>('/api/v1/auth/login', { method: 'POST', body: json({ email: email.trim(), password }) });
      setCsrfToken(result.csrfToken);
      window.location.assign('/');
    } catch (e) {
      setError(e instanceof ApiError && e.status === 401 ? 'ایمیل یا گذرواژه نادرست است.' : 'ارتباط با سرور برقرار نشد. دوباره تلاش کنید.');
      setBusy(false);
    }
  };

  return (
    <main className="login-shell">
      <section className="login-brand" aria-label="معرفی سامانه">
        <div className="login-brand-top">
          <span className="login-mark" aria-hidden="true">▣</span>
          <span>هاب فایل سازمانی</span>
        </div>
        <div className="login-brand-copy">
          <h2>فایل‌های سازمان، با امنیت و نظم</h2>
          <p>بارگذاری، اشتراک‌گذاری و نگهداری فایل‌ها در یک فضای کنترل‌شده. هر دسترسی ثبت می‌شود و هر فایل پیش از دانلود بررسی امنیتی می‌شود.</p>
        </div>
        <ul className="login-points">
          <li>دسترسی بر اساس نقش و واحد سازمانی</li>
          <li>ثبت کامل رویدادها با زنجیره‌ی حسابرسی</li>
          <li>نسخه‌بندی و بازیابی فایل‌ها</li>
        </ul>
      </section>

      <section className="login-panel">
        <form className="login-form" onSubmit={submit} noValidate>
          <h1>ورود به حساب</h1>
          <p className="login-sub">با ایمیل سازمانی خود وارد شوید.</p>

          {error && <div className="login-error" role="alert">{error}</div>}

          <label className="login-field">
            <span>ایمیل سازمانی</span>
            <input
              className="login-input"
              type="email"
              autoComplete="username"
              dir="ltr"
              placeholder="name@company.com"
              value={email}
              onChange={(e) => { setEmail(e.target.value); setError(''); }}
            />
          </label>

          <label className="login-field">
            <span>گذرواژه</span>
            <PasswordInput
              className="login-input"
              autoComplete="current-password"
              value={password}
              onChange={(e) => { setPassword(e.target.value); setError(''); }}
            />
          </label>

          <div className="login-row">
            <a className="login-link" href="/forgot-password">گذرواژه را فراموش کرده‌اید؟</a>
          </div>

          <button className="login-submit" type="submit" disabled={busy}>
            {busy ? 'در حال ورود…' : 'ورود'}
          </button>

          <p className="login-foot">ارتباط امن · کنترل دسترسی سازمانی</p>
        </form>
      </section>
    </main>
  );
}
