import type { ReactNode } from 'react';

export function StatusBadge({ state, label }: { state: string; label: string }) {
  const tone = state === 'clean' || state === 'success' ? 'clean' :
    state === 'queued' || state === 'scanning' ? 'pending' :
    state === 'rejected' || state === 'failed' || state === 'error' ? state : '';
  return <span className={`status ${tone}`} role="status">{label}</span>;
}

export function EmptyState({ title, description, icon = '▤', action }: {
  title: string;
  description?: string;
  icon?: string;
  action?: ReactNode;
}) {
  return <div className="empty" role="status">
    <div className="empty-icon" aria-hidden="true">{icon}</div>
    <strong>{title}</strong>
    {description && <p>{description}</p>}
    {action && <div className="empty-action">{action}</div>}
  </div>;
}

export function LoadingState({ label = 'در حال بارگذاری…' }: { label?: string }) {
  return <div className="loading-state" role="status" aria-live="polite">
    <span className="loading-spinner" aria-hidden="true" />
    <span>{label}</span>
  </div>;
}

export function SectionHeader({ title, description, actions }: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return <div className="section-header">
    <div><h2>{title}</h2>{description && <p>{description}</p>}</div>
    {actions && <div className="section-header-actions">{actions}</div>}
  </div>;
}
