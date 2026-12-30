'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import '@/components/name-dialog.css';

// Name dialog used for new folders and renames. Replaces the browser prompt with the design's own dialog:
// focus moves into the field, Escape cancels, the form cannot be submitted empty, and focus returns to the trigger.

export function NameDialog({
  title,
  label,
  initial = '',
  confirmLabel = 'ذخیره',
  onSubmit,
  onClose,
}: {
  title: string;
  label: string;
  initial?: string;
  confirmLabel?: string;
  onSubmit: (value: string) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  const inputRef = useRef<HTMLInputElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const fieldId = useId();
  const trimmed = value.trim();

  useEffect(() => {
    previous.current = document.activeElement as HTMLElement | null;
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', esc);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('keydown', esc);
      previous.current?.focus?.();
    };
  }, [onClose]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!trimmed) return;
    onSubmit(trimmed);
  };

  return (
    <div className="nd-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="nd-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={submit}>
        <h2 id={titleId} className="nd-title">{title}</h2>
        <label className="nd-field" htmlFor={fieldId}>
          <span>{label}</span>
          <input
            id={fieldId}
            ref={inputRef}
            className="nd-input"
            value={value}
            maxLength={255}
            autoComplete="off"
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
        <div className="nd-actions">
          <button type="button" className="nd-btn ghost" onClick={onClose}>انصراف</button>
          <button type="submit" className="nd-btn primary" disabled={!trimmed}>{confirmLabel}</button>
        </div>
      </form>
    </div>
  );
}
