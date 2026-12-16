'use client';

import { useState, type InputHTMLAttributes } from 'react';

// A password input with a show/hide button. The text is only revealed on request and is hidden again on blur.
export function PasswordInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="password-field">
      <input {...props} className={`input ${props.className ?? ''}`} type={visible ? 'text' : 'password'} onBlur={(e) => { setVisible(false); props.onBlur?.(e); }} />
      <button type="button" className="reveal-toggle" aria-pressed={visible} aria-label={visible ? 'پنهان کردن گذرواژه' : 'نمایش گذرواژه'} onClick={() => setVisible((v) => !v)} tabIndex={-1}>
        {visible ? 'پنهان' : 'نمایش'}
      </button>
    </div>
  );
}
