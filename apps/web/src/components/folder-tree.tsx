'use client';

import { useEffect, useState } from 'react';
import { Icon } from '@/components/icons';
import { api, json, uploadTus, type UploadProgress } from '@/lib/api';
import { useLocale } from '@/components/locale-provider';
import { translate } from '@/lib/i18n';

// Folder tree (children load when a node is opened) and folder upload (the directory structure is recreated on the
// server through the existing folder API; existing folders with the same name are reused, never duplicated).

type Folder = { id: string; parentId: string | null; name: string };
type Listing = { folders: Folder[] };

async function childrenOf(parentId: string | null): Promise<Folder[]> {
  const data = await api<Listing>(parentId ? `/api/v1/folders/${encodeURIComponent(parentId)}` : '/api/v1/folders');
  return data.folders;
}

// Returns the id of the folder with this name under parent, creating it when it does not exist yet.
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
  selected, onSelect, onChanged, onProgress, onError, onMoveFile, onMoveFolder,
}: {
  selected: string | null;
  onSelect: (id: string | null) => void;
  onChanged: () => void;
  onProgress: (p: UploadProgress) => void;
  onError: (e: unknown) => void;
  onMoveFile: (fileId: string, folderId: string) => void;
  onMoveFolder: (folderId: string, parentId: string | null) => void;
}) {
  const { locale } = useLocale();
  const t = (value: string) => translate(value, locale);
  const [roots, setRoots] = useState<Folder[]>([]);
  const [children, setChildren] = useState<Record<string, Folder[]>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [status, setStatus] = useState('');

  const loadRoots = async () => {
    try { setRoots(await childrenOf(null)); } catch (e) { onError(e); }
  };
  useEffect(() => { void loadRoots(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = async (id: string) => {
    const willOpen = !open[id];
    setOpen((o) => ({ ...o, [id]: willOpen }));
    if (willOpen && !children[id]) {
      try {
        const list = await childrenOf(id);
        setChildren((c) => ({ ...c, [id]: list }));
      } catch (e) { onError(e); }
    }
  };

  const renderNodes = (list: Folder[], depth: number): React.ReactNode => list.map((f) => (
    <div key={f.id}>
      <div className="tree-row" draggable onDragStart={(event) => { event.dataTransfer.setData('application/x-filehub-folder', f.id); event.dataTransfer.effectAllowed = 'move'; }} style={{ paddingInlineStart: 8 + depth * 16 }} onDragOver={(event) => { if (event.dataTransfer.types.includes('application/x-filehub-file') || event.dataTransfer.types.includes('application/x-filehub-folder')) event.preventDefault(); }} onDrop={(event) => { const fileId = event.dataTransfer.getData('application/x-filehub-file'); const folderId = event.dataTransfer.getData('application/x-filehub-folder'); if (fileId) { event.preventDefault(); event.stopPropagation(); onMoveFile(fileId, f.id); } else if (folderId && folderId !== f.id) { event.preventDefault(); event.stopPropagation(); onMoveFolder(folderId, f.id); } }}>
        <button className="tree-toggle" aria-label={t(open[f.id] ? 'بستن' : 'باز کردن')} onClick={() => void toggle(f.id)}>{open[f.id] ? '⌄' : '›'}</button>
        <button className={`tree-name ${selected === f.id ? 'active' : ''}`} onClick={() => onSelect(f.id)}><Icon name="folder" size={15} /> {f.name}</button>
      </div>
      {open[f.id] && children[f.id] && renderNodes(children[f.id] ?? [], depth + 1)}
    </div>
  ));

  const uploadFolder = async (files: File[]) => {
    if (!files.length) return;
    const cache = new Map<string, Folder[]>();
    setStatus(locale === 'fa' ? `در حال آماده‌سازی ${files.length} فایل…` : `Preparing ${files.length} files…`);
    let done = 0;
    for (const file of files) {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      const dirs = rel.split('/').slice(0, -1);
      try {
        let parent: string | null = selected;
        for (const d of dirs) parent = await findOrCreate(parent, d, cache);
        if (!parent) throw new Error(t('یک پوشه‌ی مقصد لازم است؛ ابتدا داخل پوشه‌ای بروید یا پوشه‌ی جدیدی انتخاب کنید.'));
        await uploadTus(file, parent, onProgress);
        done++;
        setStatus(locale === 'fa' ? `${done} از ${files.length} فایل ارسال شد.` : `${done} of ${files.length} files uploaded.`);
      } catch (e) {
        onError(e);
      }
    }
    setStatus(locale === 'fa' ? `${done} از ${files.length} فایل ارسال شد. بررسی امنیتی پس از ارسال انجام می‌شود.` : `${done} of ${files.length} files uploaded. Security scanning will run after upload.`);
    onChanged();
    await loadRoots();
  };

  return (
    <aside className="tree-panel" aria-label={t('درخت پوشه‌ها')}>
      <div className="tree-head">
        <strong>{t("پوشه‌ها")}</strong>
        <button className={`tree-name ${selected === null ? 'active' : ''}`} onClick={() => onSelect(null)} onDragOver={(event) => { if (event.dataTransfer.types.includes('application/x-filehub-folder')) event.preventDefault(); }} onDrop={(event) => { const folderId = event.dataTransfer.getData('application/x-filehub-folder'); if (folderId) { event.preventDefault(); onMoveFolder(folderId, null); } }} ><Icon name="files" size={15} /> {t("فضای اصلی")}</button>
      </div>
      <div className="tree-body">
        {roots.length ? renderNodes(roots, 0) : <div className="muted" style={{ padding: 8 }}>{t("هنوز پوشه‌ای ندارید.")}</div>}
      </div>
      <label className="btn small" style={{ marginTop: 10, textAlign: 'center' }}>
        ↑ ارسال پوشه‌ی کامل
        <input type="file" multiple hidden {...({ webkitdirectory: '', directory: '' } as Record<string, string>)} onChange={(e) => { const list = Array.from(e.target.files ?? []); e.target.value = ''; void uploadFolder(list); }} />
      </label>
      {status && <div className="muted" style={{ marginTop: 8 }}>{status}</div>}
    </aside>
  );
}
