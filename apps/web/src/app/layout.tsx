import type { Metadata } from 'next';
import { Lalezar, Vazirmatn } from 'next/font/google';
import './globals.css';

// Vazirmatn for body text and Lalezar for headings: both are Persian-first and render digits and letters evenly.
const vazir = Vazirmatn({ subsets: ['arabic', 'latin'], variable: '--font-body', display: 'swap' });
const lalezar = Lalezar({ subsets: ['arabic', 'latin'], weight: '400', variable: '--font-display', display: 'swap' });

export const metadata: Metadata = {
  title: 'مدیریت فایل سازمانی',
  description: 'سامانه امن نگهداری، اشتراک‌گذاری و مدیریت فایل‌های سازمانی',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="fa" dir="rtl" className={`${vazir.variable} ${lalezar.variable}`}>
      <body>{children}</body>
    </html>
  );
}
