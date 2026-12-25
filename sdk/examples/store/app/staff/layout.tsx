import '@fontsource/readex-pro/400.css';
import '@fontsource/readex-pro/600.css';
import '../globals.css';

export const metadata = { title: 'Orders', robots: { index: false } };
export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
