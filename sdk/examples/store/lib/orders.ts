import 'server-only';
import { randomBytes } from 'node:crypto';
import type { Attempt, CheckoutOrder } from 'bridrail-fintech-checkout/server';
import type { CheckoutStatus } from 'bridrail-fintech-checkout/headless';
import { customerOf, placesOf, type Place } from './customers';
import { FIELDS } from './details';
import { table } from './file';
import { products, type Lang } from './products';

export interface Order {
  id: string; lang: Lang; at: string;
  lines: { product: string; quantity: number; unitAmount: number }[];
  shipping: number; tax: number; total: number;
  /** The customer's number, and which of their places it goes to. */
  owner: string; place?: string;
  /** Missing until the customer has said it, when they came straight from the cart. */
  customer?: Place['customer']; address?: Place['address'];
  quick?: true; delivery: keyof typeof DELIVERIES;
  status: CheckoutStatus; attempts: Attempt[]; paymentId?: string; provider?: string; refunded: number; paidAgain: string[];
}

const orders = table<Order>('orders');
export const findOrder = orders.find;
export const allOrders = async () => Object.values(await orders.all()).sort((a, b) => b.at.localeCompare(a.at));
export const updateOrder = (id: string, update: (order: Order) => Order) => orders.change((all) => { if (Object.hasOwn(all, id)) all[id] = update(all[id]!); });

export type Cart = Record<string, number>;
export const DELIVERIES = {
  standard: { amount: 2000, name: { ar: 'عادي', en: 'Standard' }, note: { ar: 'من يومين إلى 4 أيام', en: '2 to 4 days' } },
  express: { amount: 3500, name: { ar: 'سريع', en: 'Express' }, note: { ar: 'غدًا', en: 'Tomorrow' } },
} as const;
/** Prices come from here and nowhere else. They include VAT, as Saudi shops show them. */
export function price(cart: Cart, delivery: keyof typeof DELIVERIES = 'standard') {
  const lines = Object.entries(cart).flatMap(([product, quantity]) => { const found = products.find(({ id }) => id === product); return found && quantity > 0 ? [{ product, quantity: Math.min(quantity, 20), unitAmount: found.price }] : []; });
  const goods = lines.reduce((sum, { quantity, unitAmount }) => sum + quantity * unitAmount, 0);
  const shipping = lines.length === 0 ? 0 : DELIVERIES[delivery].amount;
  const total = goods + shipping;
  return { lines, shipping, total, tax: Math.round((total * 15) / 115) };
}

export function createOrder(cart: Cart, lang: Lang, of: Pick<Order, 'owner' | 'place' | 'customer' | 'address' | 'quick'>): Promise<string> {
  // Whoever has this number can see the order, so nobody must be able to guess one.
  const id = `W-${randomBytes(9).toString('hex').toUpperCase()}`;
  return orders.change((all) => { all[id] = { id, lang, at: new Date().toISOString(), ...price(cart), delivery: 'standard', ...of, status: 'open', attempts: [], refunded: 0, paidAgain: [] }; return id; });
}
/** The same order with another delivery, priced again from the start. */
export const deliverBy = (id: string, delivery: string) => updateOrder(id, (order) => (Object.hasOwn(DELIVERIES, delivery) ? { ...order, delivery: delivery as Order['delivery'], ...price(Object.fromEntries(order.lines.map(({ product, quantity }) => [product, quantity])), delivery as Order['delivery']) } : order));

/** The order as the checkout wants it: with what the pay-later companies ask for, too. */
export async function forPayment(order: Order, request?: Request): Promise<CheckoutOrder> {
  const { lang, customer } = order;
  const address = order.address && { ...order.address, country: 'SA' };
  // Saved places are only for the customer whose they are, not for everyone who has the link to the order.
  const places = order.quick && customerOf(request) === order.owner ? await placesOf(order.owner) : [];
  return {
    amount: order.total, currency: 'SAR', country: 'SA', description: `${order.id}`, shippingAmount: order.shipping, taxAmount: order.tax,
    items: order.lines.map(({ product, quantity, unitAmount }) => { const found = products.find(({ id }) => id === product)!; return { name: found.name[lang], quantity, unitAmount, reference: product, category: 'Home and kitchen' }; }),
    ...(customer ? { customer: { ...customer, registeredAt: order.at, paidOrders: 0 } } : {}), ...(address ? { billing: address, shipping: address } : {}), attempts: order.attempts, status: order.status,
    ...(order.quick ? {
      addresses: { ...(order.place ? { chosen: order.place } : {}), options: places.map(({ id, address: { line1, city } }) => ({ id, name: line1, note: city })), ...(customerOf(request) === order.owner ? { fields: FIELDS } : {}) },
      delivery: { chosen: order.delivery, options: Object.entries(DELIVERIES).map(([id, { amount, name, note }]) => ({ id, name: name[lang], note: note[lang], amount })) },
    } : {}),
  };
}
