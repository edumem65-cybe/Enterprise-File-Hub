'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

type JalaliDatePickerProps = {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  clearable?: boolean;
};

type PersianParts = { year: number; month: number; day: number };

const persianCalendar = new Intl.DateTimeFormat('fa-IR-u-ca-persian-nu-latn', {
  year: 'numeric', month: 'numeric', day: 'numeric',
});
const persianDisplay = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
  year: 'numeric', month: 'long', day: 'numeric',
});
const weekdays = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'];
const numberFormat = new Intl.NumberFormat('fa-IR');

function partsOf(date: Date): PersianParts {
  const parts = persianCalendar.formatToParts(date);
  return {
    year: Number(parts.find(part => part.type === 'year')?.value),
    month: Number(parts.find(part => part.type === 'month')?.value),
    day: Number(parts.find(part => part.type === 'day')?.value),
  };
}

function parseIso(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(year, month - 1, day, 12);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
}

function isoOf(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return year + '-' + month + '-' + day;
}

function startOfPersianMonth(anchor: Date): Date {
  const target = partsOf(anchor);
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate(), 12);
  for (let i = 0; i < 32; i += 1) {
    const previous = new Date(first);
    previous.setDate(first.getDate() - 1);
    const p = partsOf(previous);
    if (p.year !== target.year || p.month !== target.month) break;
    first.setTime(previous.getTime());
  }
  return first;
}

function addPersianMonths(anchor: Date, amount: number): Date {
  const shifted = new Date(anchor);
  shifted.setDate(shifted.getDate() + amount * 31);
  return shifted;
}

export function JalaliDatePicker({
  value,
  onChange,
  placeholder = 'انتخاب تاریخ شمسی',
  className = 'input',
  disabled = false,
  clearable = true,
}: JalaliDatePickerProps) {
  const selected = parseIso(value);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<Date>(() => selected ?? new Date());
  const rootRef = useRef<HTMLDivElement>(null);
  const monthStart = useMemo(() => startOfPersianMonth(view), [view]);
  const monthParts = partsOf(monthStart);
  const cells = useMemo(() => {
    const offset = (monthStart.getDay() + 1) % 7;
    const start = new Date(monthStart);
    start.setDate(monthStart.getDate() - offset);
    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(start);
      date.setDate(start.getDate() + index);
      const parts = partsOf(date);
      return { date, day: parts.day, inMonth: parts.year === monthParts.year && parts.month === monthParts.month };
    });
  }, [monthStart, monthParts.month, monthParts.year]);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', keydown);
    };
  }, [open]);

  const choose = (date: Date) => {
    onChange(isoOf(date));
    setView(date);
    setOpen(false);
  };
  const selectedIso = selected ? isoOf(selected) : '';
  const todayIso = isoOf(new Date());

  return (
    <div className="jalali-picker" ref={rootRef}>
      <div className="jalali-picker-control">
        <button
          type="button"
          className={className + ' jalali-picker-trigger'}
          disabled={disabled}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => {
            if (!open) setView(selected ?? new Date());
            setOpen(current => !current);
          }}
        >
          <span className={selected ? '' : 'jalali-picker-placeholder'}>
            {selected ? persianDisplay.format(selected) : placeholder}
          </span>
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="16" rx="2.5"/><path d="M7.5 3v4M16.5 3v4M4 9.5h16M8 13h.01M12 13h.01M16 13h.01M8 17h.01M12 17h.01"/></svg>
        </button>
        {clearable && value && !disabled && (
          <button type="button" className="jalali-picker-clear" aria-label="پاک کردن تاریخ" onClick={() => { onChange(''); setOpen(false); }}>×</button>
        )}
      </div>
      {open && (
        <div className="jalali-calendar" role="dialog" aria-label="تقویم هجری شمسی" dir="rtl">
          <div className="jalali-calendar-header">
            <button type="button" aria-label="ماه قبل" onClick={() => setView(current => addPersianMonths(current, -1))}>›</button>
            <div className="jalali-calendar-month">
              <strong>{new Intl.DateTimeFormat('fa-IR-u-ca-persian', { month: 'long' }).format(monthStart)}</strong>
              <span>{numberFormat.format(monthParts.year)}</span>
            </div>
            <button type="button" aria-label="ماه بعد" onClick={() => setView(current => addPersianMonths(current, 1))}>‹</button>
          </div>
          <div className="jalali-calendar-weekdays">
            {weekdays.map(day => <span key={day}>{day.slice(0, 1)}</span>)}
          </div>
          <div className="jalali-calendar-days">
            {cells.map(({ date, day, inMonth }) => {
              const iso = isoOf(date);
              const isSelected = iso === selectedIso;
              const isToday = iso === todayIso;
              return (
                <button
                  type="button"
                  key={iso}
                  className={['jalali-calendar-day', !inMonth ? 'is-outside' : '', isSelected ? 'is-selected' : '', isToday ? 'is-today' : ''].filter(Boolean).join(' ')}
                  aria-pressed={isSelected}
                  onClick={() => choose(date)}
                >
                  {numberFormat.format(day)}
                </button>
              );
            })}
          </div>
          <div className="jalali-calendar-footer">
            <button type="button" onClick={() => choose(new Date())}>امروز</button>
            <span>{selected ? persianDisplay.format(selected) : 'تاریخی انتخاب نشده'}</span>
          </div>
        </div>
      )}
    </div>
  );
}
