import type { InputHTMLAttributes } from 'react';

// Passwords remain masked. The field intentionally has no reveal/peek control.
export function PasswordInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={`input ${props.className ?? ''}`}
      type="password"
      dir="ltr"
      autoComplete={props.autoComplete ?? 'current-password'}
    />
  );
}
