import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import './design-v4.css';
import './app-shell.css';
import './app-extras.css';
import './ui-polish.css';
import './ui-modern.css';
import './experience-system.css';
import './type-fixes.css';
import './theme-warm.css';
import './shell-frame.css';
import './theme-light-v2.css';
import './theme-light-sections.css';
import './shell-desktop.css';
import './uploader-redesign.css';
import { LocaleProvider } from '@/components/locale-provider';

// Fonts are shipped with the code, so rendering never depends on a third-party font CDN.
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

const configuredSiteUrl = process.env.NEXT_PUBLIC_APP_URL;
const metadataBase = configuredSiteUrl ? new URL(configuredSiteUrl) : undefined;

export const metadata: Metadata = {
  metadataBase,
  title: {
    default: 'هاب فایل سازمانی',
    template: '%s | هاب فایل سازمانی',
  },
  applicationName: 'هاب فایل سازمانی',
  robots: { index: false, follow: false },
  description: 'سامانه امن مدیریت، نگهداری، جست‌وجو و اشتراک‌گذاری اسناد و فایل‌های سازمانی با کنترل دسترسی و ثبت رویدادها.',
  openGraph: {
    type: 'website',
    locale: 'fa_IR',
    siteName: 'هاب فایل سازمانی',
    title: 'هاب فایل سازمانی',
    description: 'مدیریت امن اسناد و فایل‌های سازمانی',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f3ebe1' },
    { media: '(prefers-color-scheme: dark)', color: '#0c1714' },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="fa" dir="rtl" className={`${vazir.variable} ${lalezar.variable}`}>
      <body><LocaleProvider>{children}</LocaleProvider></body>
    </html>
  );
}
