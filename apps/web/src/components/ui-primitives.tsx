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

export function Toast({ kind, children, onDismiss }: {
  kind: 'success' | 'error' | 'info';
  children: ReactNode;
  onDismiss?: () => void;
}) {
  return <div className={`notice ${kind === 'error' ? 'error' : kind === 'success' ? 'success' : ''}`} role={kind === 'error' ? 'alert' : 'status'} aria-live={kind === 'error' ? 'assertive' : 'polite'}>
    <span>{children}</span>
    {onDismiss && <button className="btn small" style={{ float: 'left' }} onClick={onDismiss}>بستن</button>}
  </div>;
}

export function Pagination({ page, pageSize, total, onPageChange }: {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  return <nav className="pagination" aria-label="صفحه‌بندی فایل‌ها">
    <button className="btn small" disabled={page <= 1} onClick={() => onPageChange(Math.max(1, page - 1))}>قبلی</button>
    <span aria-live="polite">صفحه {page} از {pages} · {total} مورد</span>
    <button className="btn small" disabled={page >= pages} onClick={() => onPageChange(Math.min(pages, page + 1))}>بعدی</button>
  </nav>;
}

export function Dialog({ title, onClose, children }: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return <section className="modal" role="dialog" aria-modal="true" aria-label={title}>
    <div className="modal-head"><h3>{title}</h3><button className="btn small" onClick={onClose}>بستن</button></div>
    {children}
  </section>;
}
