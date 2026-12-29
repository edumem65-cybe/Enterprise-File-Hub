'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { AuditLog, type AuditRow } from '@/components/audit-log';

// "Event log" section for managers: every action in the system, with actor names, filters and search.
// Renders only the section body; the dashboard shell provides the frame and the navigation.

type RawAudit = Omit<AuditRow, 'actorName'>;
type UserLite = { id: string; firstName: string; lastName: string };

export function AuditSection() {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const [audit, users] = await Promise.all([
        api<RawAudit[]>('/api/v1/audit'),
        api<UserLite[]>('/api/v1/users?limit=200').catch(() => [] as UserLite[]),
      ]);
      const names = new Map(users.map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()]));
      setRows(audit.map((r) => ({ ...r, actorName: r.actorId ? names.get(r.actorId) ?? null : null })));
      setLoaded(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.code : 'بارگذاری گزارش انجام نشد.');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  if (error) return <div className="notice error">{error} <button className="btn small" onClick={() => void load()}>تلاش دوباره</button></div>;
  if (!loaded) return <div className="loading-state"><span className="loading-spinner" aria-hidden="true" /> در حال بارگذاری گزارش…</div>;

  return <AuditLog rows={rows} onRefresh={() => void load()} />;
}
