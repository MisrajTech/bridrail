// The one route of the checkout. It lists the ways to pay, starts payments, takes the customer back, receives the
// webhooks at /api/checkout/webhook/<provider>, and settles the order. Server only.
import { checkoutRoute } from 'bridrail-fintech-checkout/server';
import { config } from './checkout.config.ts';
//@if address || delivery
import { __FROM_DELIVERY__ } from './delivery.ts';
//@end
import { __FROM_ORDERS__ } from './orders.ts';
import { payments } from './payments.ts';

const base = process.env.PUBLIC_URL ?? 'http://localhost:3000';

export const checkout = checkoutRoute(payments, {
  ...config,
  url: `${base}/api/checkout`,
  resultUrl: (id) => `${base}/orders/${encodeURIComponent(id)}`,

  // The amount comes from here, never from the browser. If your order numbers can be guessed, use the second argument,
  // the customer’s request, to check that the order is theirs. It is absent when a webhook or a job asks.
  order: (id) => {
    const order = findOrder(id);
    if (!order) return undefined;
    const {
      amount,
      currency,
      customer,
      billing,
      shipping,
      items,
      description,
      shippingAmount,
      taxAmount,
      attempts,
      status,
      version,
    } = order;
    return {
      amount,
      currency,
      //@if country
      country: '__COUNTRY__',
      //@end
      customer,
      billing,
      shipping,
      items,
      description,
      shippingAmount,
      taxAmount,
      attempts,
      status,
      version,
      //@if delivery
      delivery: deliveryOf(order),
      //@end
      //@if address
      addresses: addressOf(order),
      //@end
    };
  },

  // False when the order has changed since: the checkout then reads it again. That is what keeps two servers from
  // starting two payments. Nothing is shipped here: if that failed, nobody would try again. See jobs.ts.
  save: (id, change, was) => {
    const reviews = (change.paidAgain ?? []).map((extra) => ({
      orderId: id,
      paymentId: extra.id,
      reason: 'Paid twice. Return this payment',
    }));
    if (change.status === 'unresolved' && change.before !== 'unresolved') {
      reviews.push({
        orderId: id,
        paymentId: change.payment?.id ?? 'unknown',
        reason: 'Nobody knows whether money moved, or another amount was paid',
      });
    }
    return savePayment(id, Number(was.version), change, reviews);
  },
  //@if delivery

  deliver: (id, option) => {
    const order = findOrder(id);
    if (order) setDelivery(id, option, ...priceWith(order, option));
  },
  //@end
  //@if address

  address: (id, to) => {
    if (!('details' in to)) return undefined; // Your customers have no saved addresses yet: see addressOf.
    const { wrong, customer, address } = place(to.details);
    if (wrong.length > 0) return { wrong };
    setAddress(id, customer, address);
    return undefined;
  },
  //@end
});
