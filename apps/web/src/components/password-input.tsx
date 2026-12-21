'use client';

import type { InputHTMLAttributes } from 'react';

// Passwords stay masked. There is intentionally no reveal control in the UI.
export function PasswordInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`input ${props.className ?? ''}`} type="password" dir="ltr" autoComplete={props.autoComplete ?? 'current-password'} />;
}
