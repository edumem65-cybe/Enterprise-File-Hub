'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from '@/components/icons';

// The row menu is the one place for secondary actions on every page: cards, rows and list items.
// Primary actions stay visible (at most two); everything else lives here. Destructive items are marked and
// placed last. Keyboard: Enter/Space opens, Escape closes, arrow keys move between items.

export type RowAction = {
  label: string;
  icon?: IconName;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  // A divider is drawn before this item (used to separate ordinary actions from destructive ones).
  dividerBefore?: boolean;
};

export function RowMenu({ label, actions }: { label: string; actions: RowAction[] }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); buttonRef.current?.focus(); }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => {
    if (open) listRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [open]);

  const move = (e: React.KeyboardEvent<HTMLUListElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
    items[next]?.focus();
  };

  return (
    <div className="row-menu" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className="row-menu-trigger"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span aria-hidden="true">⋯</span>
      </button>
      {open && (
        <ul className="row-menu-list" role="menu" ref={listRef} onKeyDown={move}>
          {actions.map((a, i) => (
            <li key={`${a.label}-${i}`} role="none" className={a.dividerBefore ? 'has-divider' : undefined}>
              <button
                type="button"
                role="menuitem"
                className={a.danger ? 'row-menu-item is-danger' : 'row-menu-item'}
                disabled={a.disabled}
                onClick={() => { setOpen(false); a.onSelect(); }}
              >
                {a.icon && <Icon name={a.icon} size={16} />}
                <span>{a.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// A row of at most two primary actions plus the menu. Used by cards, list rows and toolbars alike.
export function ActionBar({ children, menu }: { children?: ReactNode; menu?: RowAction[] }) {
  return (
    <div className="action-bar">
      {children}
      {menu && menu.length > 0 && <RowMenu label="عملیات بیشتر" actions={menu} />}
    </div>
  );
}
