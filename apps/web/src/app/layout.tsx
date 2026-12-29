import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import './design-v4.css';
import './app-shell.css';
import './app-extras.css';
import './ui-polish.css';
import './ui-modern.css';
import { LocaleProvider } from '@/components/locale-provider';

// Fonts are shipped with the code, so the build never needs to reach Google Fonts.
const vazir = localFont({
  src: [
    { path: '../fonts/Vazirmatn-Regular.ttf', weight: '400', style: 'normal' },
    { path: '../fonts/Vazirmatn-Bold.ttf', weight: '700', style: 'normal' },
  ],
  variable: '--font-body',
  display: 'swap',
});
const lalezar = localFont({
  src: '../fonts/Lalezar-Regular.ttf',
  weight: '400',
  variable: '--font-display',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'مدیریت فایل سازمانی',
  description: 'سامانه امن نگهداری، اشتراک‌گذاری و مدیریت فایل‌های سازمانی',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="fa" dir="rtl" className={`${vazir.variable} ${lalezar.variable}`}>
      <body><LocaleProvider>{children}</LocaleProvider></body>
    </html>
  );
}
