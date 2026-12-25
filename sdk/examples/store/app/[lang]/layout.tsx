import '@fontsource/readex-pro/400.css';
import '@fontsource/readex-pro/500.css';
import '@fontsource/readex-pro/600.css';
import '../globals.css';
import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { readCart } from '@/lib/cart';
import { isLang, words } from '@/lib/products';

export const viewport: Viewport = { themeColor: '#f2b632' };
export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { lang } = await params;
  return isLang(lang) ? { title: { default: words[lang].shop, template: `%s · ${words[lang].shop}` }, description: words[lang].intro } : {};
}

export default async function Layout({ children, params }: { children: React.ReactNode; params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  const t = words[lang];
  const count = Object.values(await readCart()).reduce((sum, quantity) => sum + quantity, 0);
  return (
    <html lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <body>
        <header className="top"><div className="wrap">
          <Link href={`/${lang}`} className="shop">{t.shop}</Link>
          <Link href={`/${lang === 'ar' ? 'en' : 'ar'}`} lang={lang === 'ar' ? 'en' : 'ar'}>{t.other}</Link>
          <Link href={`/${lang}/cart`} className="cartlink">{t.cart}<b>{count}</b></Link>
        </div></header>
        {children}
        <footer className="foot"><div className="wrap">{t.sample}</div></footer>
      </body>
    </html>
  );
}
