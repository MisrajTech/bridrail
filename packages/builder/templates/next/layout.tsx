import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import '../components/shop.css';
import { dirOf, first, words } from '../components/words.ts';

export const metadata: Metadata = { title: words[first].title };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang={first} dir={dirOf(first)}>
      <body>{children}</body>
    </html>
  );
}
