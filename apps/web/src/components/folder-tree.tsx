'use client';

import { useEffect, useState } from 'react';
import { api, ApiError, json, uploadTus, type UploadProgress } from '@/lib/api';

// Folder tree (children load when a node is opened) and folder upload (the directory structure is recreated on the
// server through the existing folder API; existing folders with the same name are reused, never duplicated).

type Folder = { id: string; parentId: string | null; name: string };
type Listing = { folders: Folder[] };

async function childrenOf(parentId: string | null): Promise<Folder[]> {
  const data = await api<Listing>(parentId ? `/api/v1/folders/${encodeURIComponent(parentId)}` : '/api/v1/folders');
  return data.folders;
}

// Returns the folder with this name under parent, creating it when it does not exist yet.
async function findOrCreate(parentId: string | null, name: string, cache: Map<string, Folder[]>): Promise<string> {
  const key = parentId ?? 'root';
  let list = cache.get(key);
  if (!list) { list = await childrenOf(parentId); cache.set(key, list); }
  const hit = list.find((f) => f.name.toLowerCase() === name.toLowerCase());
  if (hit) return hit.id;
  const created = await api<{ folderId: string }>('/api/v1/folders', { method: 'POST', body: json({ parentId, name }) });
  cache.set(key, [...list, { id: created.folderId, parentId, name }]);
  return created.folderId;
}

export function FolderTree({
  selected, onSelect, onChanged, onProgress, onError,
}: {
  selected: string | null;
  onSelect: (id: string | null) => void;
  onChanged: () => void;
  onProgress: (p: UploadProgress) => void;
  onError: (e: unknown) => void;
}) {
  const [roots, setRoots] = useState<Folder[]>([]);
  const [children, setChildren] = useState<Record<string, Folder[]>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [status, setStatus] = useState('');

  const loadRoots = async () => {
    try { setRoots(await childrenOf(null)); } catch (e) { onError(e); }
  };
  useEffect(() => { void loadRoots(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = async (id: string) => {
    const nowOpen = !open[id];
    setOpen((o) => ({ ...o, [id]: nowOpen }));
    if (nowOpen && !children[id]) {
      try { setChildren((c) => ({ ...c, [id]: [] })); setChildren((c) => ({ ...c, [id]: [] })); setChildren((c) => ({ ...c, [id]: [] })); setChildren((c) => ({ ...c, [id]: [] })); setChildren((c) => ({ ...c, [id]: [] })); setChildren((c) => ({ ...c, [id]: [] })); setChildren((c) => ({ ...c, [id]: [] })); setChildren((c) => ({ ...c, [id]: [] })); setChildren((c) => ({ ...c, [id]: [] })); setChildren((c) => ({ ...c, [id]: [] })); setChildren((c) => ({ ...c, [id]: [] })); setChildren((c) => ({ ...c, [id]: [] })); setChildren((c) => ({ ...c, [id]: [] })); setChildren((c) => ({ ...c, [id]: [] })); setChildren((c) => ({ ...c, [id]: await childrenOf(id) })); } catch (e) { onError(e); }
    }
  };

  const renderNodes = (list: Folder[], depth: number): React.ReactNode => list.map((f) => (
    <div key={f.id}>
      <div className="tree-row" style={{ paddingInlineStart: 8 + depth * 16 }}>
        <button className="tree-toggle" aria-label={open[f.id] ? 'بستن' : 'باز کردن'} onClick={() => void toggle(f.id)}>{open[f.id] ? '▾' : '▸'}</button>
        <button className={`tree-name ${selected === f.id ? 'active' : ''}`} onClick={() => onSelect(f.id)}>▰ {f.name}</button>
      </div>
      {open[f.id] && children[f.id] && renderNodes(children[f.id] as Folder[], depth + 1)}
    </div>
  ));

  const uploadFolder = async (files: File[]) => {
    if (!files.length) return;
    const cache = new Map<string, Folder[]>();
    const rootParent = selected; // the uploaded tree is placed inside the folder that is open now
    setStatus(`در حال آماده‌سازی ${files.length} فایل…`);
    let done = 0;
    for (const file of files) {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      const parts = rel.split('/');
      const dirs = parts.slice(0, -1);
      try {
        let parent = rootParent;
        for (const d of dirs) parent = await findOrCreate(parent, d, cache);
        const destination = parent;
        if (!destination) throw new ApiError('root_upload_not_allowed', 400);
        await uploadTus(file, destination, onProgress);
        done++;
        setStatus(`${done} از ${files.length} فایل ارسال شد.`);
      } catch (e) {
        onError(e);
      }
    }
    setStatus(`${done} از ${files.length} فایل ارسال شد. بررسی امنیتی پس از ارسال انجام می‌شود.`);
    onChanged();
    await loadRoots();
  };

  return (
    <aside className="tree-panel" aria-label="درخت پوشه‌ها">
      <div className="tree-head">
        <strong>پوشه‌ها</strong>
        <button className={`tree-name ${selected === null ? 'active' : ''}`} onClick={() => onSelect(null)}>فضای اصلی</button>
      </div>
      <div className="tree-body">
        {roots.length ? renderNodes(roots, 0) : <div className="muted" style={{ padding: 8 }}>هنوز پوشه‌ای ندارید.</div>}
      </div>
      <label className="btn small" style={{ marginTop: 10, textAlign: 'center' }}>
        ↑ ارسال پوشه‌ی کامل
        <input type="file" multiple hidden {...({ webkitdirectory: '', directory: '' } as Record<string, string>)} onChange={(e) => { const list = Array.from(e.target.files ?? []); e.target.value = ''; void uploadFolder(list); }} />
      </label>
      {status && <div className="muted" style={{ marginTop: 8 }}>{status}</div>}
    </aside>
  );
}
