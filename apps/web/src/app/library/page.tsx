import type { Metadata } from 'next';
import LibraryView from './library-view';

type Category = { id: string; parentId: string | null; name: string; sortOrder: number };

export const dynamic = 'force-dynamic';

const publicUrl = process.env.NEXT_PUBLIC_APP_URL
  ? new URL('/library', process.env.NEXT_PUBLIC_APP_URL)
  : undefined;

export const metadata: Metadata = {
  title: 'کتابخانه عمومی اسناد',
  description: 'دسترسی به فایل‌ها و اسناد تأییدشده و منتشرشده برای عموم.',
  alternates: publicUrl ? { canonical: publicUrl } : undefined,
  robots: { index: true, follow: true },
  openGraph: {
    title: 'کتابخانه عمومی اسناد | هاب فایل سازمانی',
    description: 'مرور و دریافت اسناد عمومی منتشرشده',
    type: 'website',
    locale: 'fa_IR',
    url: publicUrl,
  },
};

async function getPublicCategories(): Promise<Category[] | null> {
  const apiBase = (process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:8080').replace(/\/$/, '');
  try {
    const response = await fetch(`${apiBase}/api/v1/library/categories`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) return null;
    const data: unknown = await response.json();
    return Array.isArray(data) ? data as Category[] : null;
  } catch {
    // Client-side fetching remains the fallback when the API is temporarily unreachable from SSR.
    return null;
  }
}

export default async function PublicLibraryPage() {
  const categories = await getPublicCategories();
  return <LibraryView initialCategories={categories} />;
}
