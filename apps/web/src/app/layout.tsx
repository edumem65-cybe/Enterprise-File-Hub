import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'مدیریت فایل سازمانی',
  description: 'سامانه امن نگهداری، اشتراک‌گذاری و مدیریت فایل‌های سازمانی',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="fa" dir="rtl"><body>{children}</body></html>;
}