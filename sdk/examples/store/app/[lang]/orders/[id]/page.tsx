import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Checkout, Template } from 'bridrail-fintech-checkout/react';
import { findOrder } from '@/lib/orders';
import { words, type Lang } from '@/lib/products';

type Props = { params: Promise<{ lang: Lang; id: string }> };
export const generateMetadata = async ({ params }: Props): Promise<Metadata> => ({ title: words[(await params).lang]?.order, robots: { index: false } });

/** Paying, the wait after it, and the receipt are one page: the checkout knows which of them it is. */
export default async function OrderPage({ params }: Props) {
  const { lang, id } = await params;
  const order = await findOrder(id);
  if (!order) notFound();
  const t = words[lang];
  return (
    <main className="wrap two pay">
      <div><h1>{t.order}</h1>
        {order.quick ? <Template order={id} locale={lang} bare logos /> : <Checkout order={id} locale={lang} logos />}</div>
      {order.customer && order.address && <aside className="side"><h2>{t.delivered}</h2><p>{order.customer.firstName} {order.customer.lastName}<br />{order.address.line1}<br />{order.address.city} {order.address.postalCode}</p></aside>}
    </main>
  );
}
