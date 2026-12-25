// What the checkout asks for besides the payment. Replace the prices and the checks with your own.
//@if ts
import type { __DELIVERY_TYPES__ } from 'bridrail-fintech-checkout/server';
import type { Order } from './orders.ts';
//@end
//@if delivery

/** Prices in whole minor units. `standard` is what a new order starts with, so it is free. */
const OPTIONS = [
  { id: 'standard', name: '__STANDARD__', note: '__STANDARD_NOTE__', amount: 0 },
  { id: 'express', name: '__EXPRESS__', note: '__EXPRESS_NOTE__', amount: __EXPRESS_AMOUNT__ },
];

export const deliveryOf = ({ delivery }: Order): Delivery => ({ chosen: delivery, options: OPTIONS });

/** The amount of the order with another delivery: the goods stay what they are. Returns the new amount and the part of it for the delivery. */
export function priceWith(order: Order, option: string): [amount: number, shippingAmount: number] {
  const price = (id: string) => OPTIONS.find((one) => one.id === id)?.amount ?? 0;
  return [order.amount - price(order.delivery) + price(option), price(option)];
}
//@end
//@if address

const FIELDS: AddressField[] = [__ADDRESS_FIELDS__];

/** `options` is for the saved addresses of a customer who is signed in. Only ever give them to that customer. */
export const addressOf = ({ shipping }: Order): Addresses =>
  shipping?.line1
    ? { chosen: 'typed', options: [{ id: 'typed', name: shipping.line1, note: shipping.city }], fields: FIELDS }
    : { options: [], fields: FIELDS };

const CHECKS: Partial<Record<AddressField, RegExp>> = {
  phone: /^\+[1-9]\d{7,14}$/,
  email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  postalCode: /^[\w -]{3,12}$/,
};
/** What the customer typed, checked, in the shape the providers take. */
export function place(details: AddressDetails): {
  wrong: AddressField[];
  customer: Order['customer'];
  address: Order['shipping'];
} {
  // “050 123 4567” is how people write a number, and +966501234567 is how providers want it.
  const phone = details.phone
    ?.replace(/[\s()-]/g, '')
    .replace(/^00/, '+')
    .replace(/^0/, '__DIAL__');
  const given = { ...details, phone };
  const wrong = FIELDS.filter((field) => !(CHECKS[field] ?? /\S/).test(given[field] ?? ''));
  const { firstName, lastName, email, line1, city, postalCode } = given;
  return {
    wrong,
    customer: { firstName, lastName, email, phone, registeredAt: new Date().toISOString() },
    address: { line1, city, postalCode, country: '__COUNTRY__' },
  };
}
//@end
