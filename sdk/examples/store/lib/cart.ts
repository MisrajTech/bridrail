import 'server-only';
import { cookies } from 'next/headers';
import type { Cart } from './orders';

export async function readCart(): Promise<Cart> {
  try {
    const cart: unknown = JSON.parse((await cookies()).get('cart')?.value ?? '{}');
    return Object.fromEntries(Object.entries(cart as Cart).filter(([, quantity]) => Number.isInteger(quantity) && quantity > 0));
  } catch { return {}; }
}
export const writeCart = async (cart: Cart) => { (await cookies()).set('cart', JSON.stringify(cart), { httpOnly: true, sameSite: 'lax', secure: process.env.PUBLIC_URL?.startsWith('https') ?? false, path: '/', maxAge: 60 * 60 * 24 * 14 }); };
