'use client';

import { useState, type InputHTMLAttributes } from 'react';

// Password field with a peek icon: the text is revealed only while the icon is pressed/hovered/held down,
// and goes back to masked the instant it is released — never a toggle that stays revealed.
export function PasswordInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const [peeking, setPeeking] = useState(false);
  const hide = () => setPeeking(false);
  const show = () => setPeeking(true);

  return (
    <div className="password-field">
      <input
        {...props}
        className={`input ${props.className ?? ''}`}
        type={peeking ? 'text' : 'password'}
        dir="ltr"
        autoComplete={props.autoComplete ?? 'current-password'}
        onBlur={(e) => { hide(); props.onBlur?.(e); }}
      />
      <button
        type="button"
        className="reveal-toggle"
        aria-label="نگه دارید تا گذرواژه نمایش داده شود"
        tabIndex={-1}
        onMouseDown={show}
        onMouseUp={hide}
        onMouseLeave={hide}
        onTouchStart={show}
        onTouchEnd={hide}
        onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); show(); } }}
        onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') hide(); }}
      >
        👁
      </button>
    </div>
  );
}
