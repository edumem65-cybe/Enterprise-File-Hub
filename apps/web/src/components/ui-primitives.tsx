import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useLocale } from '@/components/locale-provider';
import { translate } from '@/lib/i18n';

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
  const { locale } = useLocale();
  const t = (value: string) => translate(value, locale);
  return <div className="empty" role="status">
    <div className="empty-icon" aria-hidden="true">{icon}</div>
    <strong>{t(title)}</strong>
    {description && <p>{t(description)}</p>}
    {action && <div className="empty-action">{action}</div>}
  </div>;
}

export function LoadingState({ label = 'در حال بارگذاری…' }: { label?: string }) {
  const { locale } = useLocale();
  const t = (value: string) => translate(value, locale);
  return <div className="loading-state" role="status" aria-live="polite">
    <span className="loading-spinner" aria-hidden="true" />
    <span>{t(label)}</span>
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
  const { locale } = useLocale();
  const t = (value: string) => translate(value, locale);
  return <div className={`notice ${kind === 'error' ? 'error' : kind === 'success' ? 'success' : ''}`} role={kind === 'error' ? 'alert' : 'status'} aria-live={kind === 'error' ? 'assertive' : 'polite'}>
    <span>{typeof children === 'string' ? t(children) : children}</span>
    {onDismiss && <button type="button" className="btn small" style={{ float: 'left' }} onClick={onDismiss}>{t('بستن')}</button>}
  </div>;
}

export function Pagination({ page, pageSize, total, onPageChange }: {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
}) {
  const { locale } = useLocale();
  const t = (value: string) => translate(value, locale);
  const format = (value: number) => new Intl.NumberFormat(locale === 'fa' ? 'fa-IR' : 'en-US').format(value);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  return <nav className="pagination" aria-label={t('صفحه‌بندی فایل‌ها')}>
    <button type="button" className="btn small" disabled={page <= 1} onClick={() => onPageChange(Math.max(1, page - 1))}>{t('قبلی')}</button>
    <span aria-live="polite">{t('صفحه')} {format(page)} {t('از')} {format(pages)} · {format(total)} {t('مورد')}</span>
    <button type="button" className="btn small" disabled={page >= pages} onClick={() => onPageChange(Math.min(pages, page + 1))}>{t('بعدی')}</button>
  </nav>;
}

export function Dialog({ title, onClose, children }: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { locale } = useLocale();
  const t = (value: string) => translate(value, locale);
  const titleId = useId();
  const dialogRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); closeRef.current(); return; }
      if (event.key !== 'Tab') return;
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])');
      if (!focusable?.length) { event.preventDefault(); return; }
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => { document.removeEventListener('keydown', onKeyDown); previous?.focus(); };
  }, []);
  return <section ref={dialogRef} tabIndex={-1} className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
    <div className="modal-head"><h3 id={titleId}>{t(title)}</h3><button type="button" className="btn small" onClick={onClose}>{t('بستن')}</button></div>
    {children}
  </section>;
}

export function FormField({ label, htmlFor, hint, children }: {
  label: string; htmlFor?: string; hint?: string; children: ReactNode;
}) {
  return <div className="field">
    {htmlFor ? <label htmlFor={htmlFor}>{label}</label> : <span>{label}</span>}
    {children}{hint && <small className="muted">{hint}</small>}
  </div>;
}

export function Dropdown({ label, value, onChange, options, className = 'input', disabled = false }: {
  label: string; value: string; onChange: (value: string) => void;
  options: { value: string; label: string }[]; className?: string; disabled?: boolean;
}) {
  return <select className={className} aria-label={label} value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
    {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select>;
}

export interface DataTableColumn<T> { key: string; label: string; render: (row: T) => ReactNode; }

export function DataTable<T extends { id: string }>({ rows, columns, empty }: {
  rows: T[]; columns: DataTableColumn<T>[]; empty?: ReactNode;
}) {
  const { locale } = useLocale();
  const t = (value: string) => translate(value, locale);
  return <div className="table-wrap">
    <table><caption className="sr-only">{t('جدول داده‌ها')}</caption><thead><tr>{columns.map((column) => <th key={column.key}>{column.label}</th>)}</tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id}>{columns.map((column) => <td key={column.key}>{column.render(row)}</td>)}</tr>)}</tbody>
    </table>
    {rows.length === 0 && (empty ?? <EmptyState title={t('موردی برای نمایش وجود ندارد')} />)}
  </div>;
}
