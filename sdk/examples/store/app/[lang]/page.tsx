import { AddButton } from '../add-button';
import { Drawing } from '../drawings';
import { Price } from 'bridrail-fintech-checkout/react';
import { readCart } from '@/lib/cart';
import { products, words, type Lang } from '@/lib/products';

export default async function Home({ params }: { params: Promise<{ lang: Lang }> }) {
  const { lang } = await params;
  const t = words[lang];
  const cart = await readCart();
  return (
    <main>
      <section className="open"><div className="wrap">
        <div><h1>{t.title}</h1><p>{t.intro}</p><a className="button" href="#shop">{t.see}</a></div>
        <Drawing of="dallah" />
      </div></section>
      <section className="goods wrap" id="shop">
        <h2>{t.all}</h2>
        <ul className="grid">
          {products.map((product) => (
            <li className="item" key={product.id}>
              <div className="shelf"><Drawing of={product.id} /></div>
              <h3>{product.name[lang]}</h3><p>{product.line[lang]}</p>
              <div className="buy"><strong><Price amount={product.price} locale={lang} /></strong><AddButton product={product.id} name={product.name[lang]} label={t.add} count={cart[product.id] ?? 0} /></div>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
