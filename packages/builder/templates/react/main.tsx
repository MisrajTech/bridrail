import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { CheckoutPage } from './checkout-page.tsx';
import './shop.css';
//@if views
import { StaffPage } from './staff-page.tsx';
//@end
import { dirOf, langOf, words } from './words.ts';

// `/orders/<number>`__STAFF_PATH__. With a router of your own, put the pages there instead.
//@if views
const [, area, id = ''] = location.pathname.split('/');
//@else
const id = location.pathname.split('/')[2] ?? '';
//@end
const locale = langOf(location.search);
document.documentElement.lang = locale;
document.documentElement.dir = dirOf(locale);
document.title = words[locale].title;

//@if views
const page = area === 'staff' ? <StaffPage view={id} locale={locale} /> : <CheckoutPage order={id} locale={locale} />;
//@else
const page = <CheckoutPage order={id} locale={locale} />;
//@end
createRoot(document.getElementById('app')!).render(<StrictMode>{page}</StrictMode>);
