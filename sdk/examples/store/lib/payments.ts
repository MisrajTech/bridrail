import 'server-only';
import { Payments } from 'bridrail-fintech';
import { FileState } from 'bridrail-fintech/agent';
import { simulatorFetch } from 'bridrail-fintech/testing';
import { checkoutRoute } from 'bridrail-fintech-checkout/server';
import config from '../checkout.config.json';
import { customerOf, keepPlace, placesOf } from './customers';
import { readDetails } from './details';
import { deliverBy, findOrder, forPayment, updateOrder } from './orders';

const simulator = process.env.PAYMENT_SIMULATOR;
const url = process.env.PUBLIC_URL ?? 'http://localhost:3000';

// Everything this shop knows about payments. Which providers there are is in the environment; how the checkout
// looks is in checkout.config.json. Neither this file nor any page changes when they do.
// Made when it is first needed, so that the shop can be compiled without any keys.
let made: Payments | undefined;
export const payments = () => made ??= new Payments({
  // Idempotency keys that outlive a restart. With more than one server, use a shared store instead.
  store: new FileState('.data/payments'),
  ...(simulator ? { fetch: simulatorFetch(simulator) } : {}),
});

let route: ReturnType<typeof checkoutRoute> | undefined;
export const checkout = () => route ??= checkoutRoute(payments(), {
  ...config as object,
  url: `${url}/api/checkout`,
  order: async (id, request) => { const order = await findOrder(id); return order && forPayment(order, request); },
  deliver: (id, option) => deliverBy(id, option),
  address: async (id, to, request) => {
    const order = await findOrder(id);
    // Only the customer who placed the order says where it goes.
    if (!order || customerOf(request) !== order.owner) return undefined;
    if ('option' in to) {
      const place = (await placesOf(order.owner)).find((one) => one.id === to.option);
      if (place) await updateOrder(id, (now) => ({ ...now, customer: place.customer, address: place.address, place: place.id }));
      return undefined;
    }
    const { wrong, place } = readDetails(to.details);
    if (wrong.length > 0) return { wrong };
    const kept = await keepPlace(order.owner, place);
    await updateOrder(id, (now) => ({ ...now, ...place, place: kept.id }));
    return undefined;
  },
  save: (id, { attempts, status, payment, paidAgain }) => updateOrder(id, (order) => ({ ...order, attempts, status, paymentId: payment?.id ?? order.paymentId, provider: payment?.provider ?? order.provider, paidAgain: paidAgain?.map((extra) => extra.id) ?? [] })),
  resultUrl: (id) => `${url}/orders/${id}`,
});
