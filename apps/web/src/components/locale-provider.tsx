'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Locale } from '@/lib/i18n';

type LocaleContextValue = { locale: Locale; setLocale: (locale: Locale) => void };
const LocaleContext = createContext<LocaleContextValue | null>(null);

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState<Locale>('fa');
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('filehub:locale');
      const savedDirection = window.localStorage.getItem('filehub:direction');
      if (saved === 'fa' || saved === 'en') setLocale(saved);
      document.documentElement.dir = savedDirection === 'ltr' || savedDirection === 'rtl'
        ? savedDirection
        : saved === 'en' ? 'ltr' : 'rtl';
    } catch {
      // Storage can be unavailable in privacy-restricted browser contexts.
    }
  }, []);
  useEffect(() => {
    document.documentElement.lang = locale;
    try {
      window.localStorage.setItem('filehub:locale', locale);
    } catch {
      // The current session still works when persistence is unavailable.
    }
  }, [locale]);
  return <LocaleContext.Provider value={{ locale, setLocale }}>{children}</LocaleContext.Provider>;
}

export function useLocale(): LocaleContextValue {
  const value = useContext(LocaleContext);
  if (!value) throw new Error('useLocale must be used inside LocaleProvider');
  return value;
}
