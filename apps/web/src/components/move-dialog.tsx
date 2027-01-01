'use client';

import { useEffect, useId, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { Icon } from '@/components/icons';
import '@/components/move-dialog.css';

// Choose a destination folder for a file or a folder. Shows the whole tree with indentation.
// The folder being moved and its own sub-folders cannot be chosen (the server enforces this too).

type Folder = { id: string; parentId: string | null; name: string };

async function childrenOf(parentId: string | null): Promise<Folder[]> {
  const data = await api<{ folders: Folder[] }>(parentId ? `/api/v1/folders/${encodeURIComponent(parentId)}` : '/api/v1/folders');
  return data.folders;
}

export function MoveDialog({
  title,
  currentParentId,
  excludeFolderId,
  onPick,
  onClose,
}: {
  title: string;
  currentParentId: string | null;
  excludeFolderId?: string;
  onPick: (targetId: string | null) => void;
  onClose: () => void;
}) {
  const [target, setTarget] = useState<string | null | undefined>(undefined);
  const [children, setChildren] = useState<Record<string, Folder[]>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [roots, setRoots] = useState<Folder[] | null>(null);
  const [error, setError] = useState('');
  const titleId = useId();

  useEffect(() => {
    childrenOf(null).then(setRoots).catch((e) => setError(e instanceof ApiError ? e.code : 'بارگذاری پوشه‌ها انجام نشد.'));
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);

  const toggle = async (id: string) => {
    const willOpen = !open[id];
    setOpen((o) => ({ ...o, [id]: willOpen }));
    if (willOpen && !children[id]) {
      try {
        const list = await childrenOf(id);
        setChildren((c) => ({ ...c, [id]: list }));
      } catch (e) { setError(e instanceof ApiError ? e.code : 'بارگذاری زیرپوشه‌ها انجام نشد.'); }
    }
  };

  const disabled = (id: string) => id === excludeFolderId;

  const renderNodes = (list: Folder[], depth: number): React.ReactNode => list.map((f) => (
    <div key={f.id} role="none">
      <div className="mv-row" style={{ paddingInlineStart: 6 + depth * 18 }}>
        <button type="button" className="mv-toggle" aria-label={open[f.id] ? 'بستن' : 'باز کردن'} onClick={() => void toggle(f.id)}>
          <Icon name={open[f.id] ? 'chevron-down' : 'move'} size={13} />
        </button>
        <button
          type="button"
          role="option"
          aria-selected={target === f.id}
          disabled={disabled(f.id)}
          className={target === f.id ? 'mv-item is-on' : 'mv-item'}
          onClick={() => setTarget(f.id)}
        >
          <Icon name="folder" size={16} /> {f.name}
          {f.id === currentParentId && <span className="mv-current">فعلی</span>}
        </button>
      </div>
      {open[f.id] && children[f.id] && renderNodes(children[f.id] ?? [], depth + 1)}
    </div>
  ));

  const confirm = () => {
    if (target === undefined) return;
    onPick(target);
  };

  return (
    <div className="mv-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="mv-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className="mv-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="mv-close" onClick={onClose} aria-label="بستن"><Icon name="x" size={16} /></button>
        </header>
        {error && <div className="notice error">{error}</div>}
        <div className="mv-list" role="listbox" aria-label="پوشه‌ی مقصد">
          <div className="mv-row" style={{ paddingInlineStart: 6 }}>
            <span className="mv-toggle-spacer" />
            <button
              type="button"
              role="option"
              aria-selected={target === null}
              className={target === null ? 'mv-item is-on' : 'mv-item'}
              onClick={() => setTarget(null)}
            >
              <Icon name="files" size={16} /> فضای اصلی
              {currentParentId === null && <span className="mv-current">فعلی</span>}
            </button>
          </div>
          {roots === null ? <div className="mv-loading">در حال بارگذاری…</div> : renderNodes(roots, 0)}
        </div>
        <footer className="mv-actions">
          <button type="button" className="btn" onClick={onClose}>انصراف</button>
          <button type="button" className="btn primary" disabled={target === undefined} onClick={confirm}>انتقال به این پوشه</button>
        </footer>
      </div>
    </div>
  );
}
