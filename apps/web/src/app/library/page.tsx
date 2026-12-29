import type { Metadata } from 'next';
import LibraryView from './library-view';

export const metadata: Metadata = {
  title: 'کتابخانه عمومی اسناد',
  description: 'دسترسی به فایل‌ها و اسناد تأییدشده و منتشرشده برای عموم.',
  alternates: { canonical: '/library' },
  robots: { index: true, follow: true },
  openGraph: {
    title: 'کتابخانه عمومی اسناد | هاب فایل سازمانی',
    description: 'مرور و دریافت اسناد عمومی منتشرشده',
    type: 'website',
    locale: 'fa_IR',
  },
};

export default function PublicLibraryPage() {
  return <LibraryView />;
}
