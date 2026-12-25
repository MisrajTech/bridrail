'use client';
import { useEffect, useState } from 'react';
import { loadOrders } from './orders-data.ts';
//@if ts
import type { Loaded } from './orders-data.ts';
//@end
import { __VIEWS__ } from './orders-view.tsx';
//@if signs
import './signs.ts';
//@end
import { dirOf, pages, words } from './words.ts';
//@if ts
import type { Lang } from './words.ts';
//@end

/** The pages for the people who run the shop: `/staff/<page>`. The server refuses everybody until `isStaff` is written. */
export function StaffPage({ view, locale }: { view: string; locale: Lang }) {
  const page = pages.find(({ id }) => id === view);
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  useEffect(() => {
    let current = true;
    setLoaded({ state: 'loading' });
    if (page) void loadOrders(page).then((result) => current && setLoaded(result));
    return () => {
      current = false;
    };
  }, [page]);

  const text = words[locale];
  const orders = loaded.state === 'ready' ? loaded.orders : [];
  const some = orders.length > 0;
  if (!page) return <main className="shop staff">{text.noPage}</main>;
  return (
    <main className="shop staff" lang={locale} dir={dirOf(locale)}>
      <nav>
        {pages.map(({ id, title }) => (
          <a key={id} href={`/staff/${id}?lang=${locale}`} aria-current={id === view ? 'page' : undefined}>
            {title[locale]}
          </a>
        ))}
      </nav>
      <h1>{page.title[locale]}</h1>
      <div role="status">
        {loaded.state !== 'ready' && <p>{text[loaded.state]}</p>}
        {loaded.state === 'ready' && !some && <p>{text.empty}</p>}
      </div>
      {/*@if table*/}
      {some && page.kind === 'table' && <OrdersTable orders={orders} columns={page.columns} locale={locale} />}
      {/*@end*/}
      {/*@if cards*/}
      {some && page.kind === 'cards' && <OrderCards orders={orders} columns={page.columns} locale={locale} />}
      {/*@end*/}
      {/*@if chart*/}
      {some && page.kind === 'chart' && <OrdersChart orders={orders} locale={locale} title={page.title[locale]} />}
      {/*@end*/}
      {/*@if timeline*/}
      {some && page.kind === 'timeline' && <OrdersTimeline orders={orders} columns={page.columns} locale={locale} />}
      {/*@end*/}
    </main>
  );
}
