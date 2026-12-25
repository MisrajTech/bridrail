import Link from 'next/link';
import type { Metadata } from 'next';
import { change, quickOrder } from '../../actions';
import { Drawing } from '../../drawings';
import { Price } from 'bridrail-fintech-checkout/react';
import { Details } from './details';
import { readCart } from '@/lib/cart';
import { price } from '@/lib/orders';
import { products, words, type Lang } from '@/lib/products';

type Props = { params: Promise<{ lang: Lang }> };
export const generateMetadata = async ({ params }: Props): Promise<Metadata> => ({ title: words[(await params).lang]?.cart });

export default async function CartPage({ params }: Props) {
  const { lang } = await params;
  const t = words[lang];
  const { lines, shipping, tax, total } = price(await readCart());
  if (lines.length === 0) return <main className="wrap two one"><div><h1>{t.empty}</h1><Link className="button" href={`/${lang}`}>{t.back}</Link></div></main>;
  return (
    <main className="wrap two">
      <section>
        <h1>{t.cart}</h1>
        <ul className="lines">
          {lines.map(({ product, quantity, unitAmount }) => {
            const { name } = products.find(({ id }) => id === product)!;
            return (
              <li key={product}><Drawing of={product} />
                <div><h3>{name[lang]}</h3>
                  <form className="count">
                    <button formAction={change.bind(null, product, -1)} aria-label={`${t.less}: ${name[lang]}`}>−</button><output>{quantity}</output><button formAction={change.bind(null, product, 1)} aria-label={`${t.more}: ${name[lang]}`}>+</button>
                  </form></div>
                <span className="sum"><Price amount={unitAmount * quantity} locale={lang} /></span></li>
            );
          })}
        </ul>
        <div className="sums"><p><span>{t.delivery}</span><span><Price amount={shipping} locale={lang} /></span></p><p className="big"><span>{t.total}</span><span><Price amount={total} locale={lang} /></span></p><p className="soft"><span>{t.vat}</span><span><Price amount={tax} locale={lang} /></span></p></div>
        <form action={quickOrder.bind(null, lang)}><button className="button quick">{t.quick}</button></form>
      </section>
      <Details lang={lang} />
    </main>
  );
}
