'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { DocumentManagementPanel } from '@/components/document-management';
import type { Role } from '@/lib/sections';

// "Documents" section of the unified dashboard. The full document management (types, metadata, tags, numbering,
// review flow, comments, saved searches, expiry) lives in DocumentManagementPanel and is reused here as is.
// The file picker lists the user's recent files; the advanced search inside the panel reaches every document.

export function DocumentsSection({ role, userId }: { role: Role; userId: string }) {
  const [files, setFiles] = useState<{ id: string; name: string }[] | null>(null);

  useEffect(() => {
    api<{ id: string; name: string }[]>('/api/v1/recent')
      .then(setFiles)
      .catch(() => setFiles([]));
  }, []);

  if (files === null) return <div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری اسناد…</div>;
  return <DocumentManagementPanel files={files} canManage={role !== 'user'} actorId={userId} />;
}
