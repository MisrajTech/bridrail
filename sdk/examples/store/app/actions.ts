'use server';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { readCart, writeCart } from '@/lib/cart';
import { keepPlace, placesOf, whoIsThis } from '@/lib/customers';
import { readDetails } from '@/lib/details';
import { createOrder, price } from '@/lib/orders';
import { isLang, products } from '@/lib/products';

export async function change(product: string, by: number) {
  if (!products.some(({ id }) => id === product)) return;
  const cart = await readCart();
  const quantity = Math.min(20, Math.max(0, (cart[product] ?? 0) + Math.trunc(by)));
  if (quantity === 0) delete cart[product]; else cart[product] = quantity;
  await writeCart(cart);
  revalidatePath('/', 'layout');
}

export interface FormState { wrong: string[]; values: Record<string, string> }
export async function placeOrder(lang: string, _before: FormState, form: FormData): Promise<FormState> {
  const { values, wrong, place } = readDetails(Object.fromEntries(form));
  const cart = await readCart();
  if (wrong.length > 0 || price(cart).lines.length === 0) return { wrong, values };
  const owner = await whoIsThis();
  await keepPlace(owner, place);
  const id = await createOrder(cart, isLang(lang) ? lang : 'ar', { owner, ...place });
  await writeCart({});
  redirect(`/${isLang(lang) ? lang : 'ar'}/orders/${id}`);
}

/** Straight to the order: the checkout asks for whatever is missing, and a returning customer has nothing to fill in. */
export async function quickOrder(lang: string) {
  const cart = await readCart();
  if (price(cart).lines.length === 0) return;
  const owner = await whoIsThis();
  const last = (await placesOf(owner)).at(-1);
  const id = await createOrder(cart, isLang(lang) ? lang : 'ar', { owner, quick: true, ...(last ? { customer: last.customer, address: last.address, place: last.id } : {}) });
  await writeCart({});
  redirect(`/${isLang(lang) ? lang : 'ar'}/orders/${id}`);
}
