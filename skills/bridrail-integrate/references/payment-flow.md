# The flow of a payment

Order on your server → look at the payment it already has → `create` → customer pays at the provider → `retrieve` or webhook → `isPaid` → paid and "to ship" in one write → a worker ships.

This is complete and runs offline. In a project, each function of `db` is one statement in the database, and its condition is what keeps two servers, a restart or a slow answer from doing harm.

```js file=payment-flow.mjs run
import assert from 'node:assert/strict';
import { isPaid, isPaymentError, Payments } from 'bridrail-fintech';
import { startSimulator } from 'bridrail-fintech/testing';

const practice = await startSimulator(); // stands in for Moyasar. In a project: new Payments(), and the environment decides
let creates = 0;
const fetch = (url, init) => { if (init?.method === 'POST') creates += 1; return practice.fetch(url, init); };
const connect = () => new Payments({ provider: 'moyasar', credentials: { secretKey: 'made-up' }, fetch });
let payments = connect();

const orders = new Map(['o1', 'o2'].map((reference) => [reference, { reference, amount: 15000, currency: 'SAR', status: 'open', attempt: 1 }]));
const forPeople = [];
const update = (reference, when, change) => { const order = orders.get(reference); if (!when(order)) return false; Object.assign(order, change); return true; };
const db = {
  find: (reference) => structuredClone(orders.get(reference)),
  // WHERE status = 'open' AND payment_id IS NULL AND started_at IS NULL: of all who press "pay", one goes on
  claim: (reference) => update(reference, (o) => o.status === 'open' && !o.paymentId && !o.startedAt, { startedAt: Date.now() }),
  savePayment: (reference, paymentId, nextAction) => update(reference, () => true, { paymentId, nextAction }),
  // WHERE payment_id = $2: a slow look at an old payment cannot erase a newer one
  endAttempt: (reference, paymentId, attempt) => update(reference, (o) => o.status === 'open' && o.paymentId === paymentId, { attempt: attempt + 1, paymentId: undefined, nextAction: undefined, startedAt: undefined }),
  // WHERE status IN ('open', 'unresolved'). "Paid" and "to ship" in one write
  markPaid: (reference, paidWith, capturedAmount) => update(reference, (o) => ['open', 'unresolved'].includes(o.status), { status: 'paid', paidWith, capturedAmount, toShip: true }),
  markUnresolved: (reference) => update(reference, (o) => o.status === 'open', { status: 'unresolved' }),
  // INSERT … ON CONFLICT DO NOTHING
  tellPerson: (reference, paymentId, reason) => { if (!forPeople.some((entry) => entry.paymentId === paymentId)) forPeople.push({ reference, paymentId, reason }); },
};

async function startPayment(reference) {
  let order = db.find(reference);
  if (order.status !== 'open') return { status: order.status };
  if (order.paymentId) { // look before you create: the key may be forgotten
    const payment = await look(reference, order);
    order = db.find(reference);
    if (order.status !== 'open') return { status: order.status };
    if (order.paymentId) return payment.status === 'requires_action' ? { status: 'open', nextAction: order.nextAction } : { status: 'processing' };
  }
  if (!db.claim(reference)) return { status: 'processing' }; // older than five minutes: that process died, so mark it unresolved
  let payment;
  try {
    payment = await payments.create({
      amount: order.amount, currency: order.currency, reference,
      returnUrl: `https://shop.example/orders/${reference}/return`,
      webhookUrl: 'https://shop.example/webhooks/{provider}', // the SDK puts the provider's id here
      idempotencyKey: `${reference}/payment-${order.attempt}`,
    });
  } catch (error) {
    if (isPaymentError(error) && error.outcome === 'not_processed' && !['provider_error', 'idempotency_in_progress', 'idempotency_conflict'].includes(error.code)) {
      update(reference, (o) => !o.paymentId, { startedAt: undefined, attempt: order.attempt + 1 }); // certainly nothing happened
      throw error;
    }
    db.markUnresolved(reference); // the provider may have acted
    db.tellPerson(reference, `attempt ${order.attempt}`, 'no answer');
    return { status: 'unresolved' };
  }
  db.savePayment(reference, payment.id, payment.nextAction);
  return { status: 'open', nextAction: payment.nextAction };
}

/** For the return page, and for a job over orders that stay open. */
async function look(reference, { paymentId, attempt }) {
  const payment = await payments.retrieve(paymentId);
  settle({ ...payment, reference });
  if (['failed', 'canceled', 'expired'].includes(payment.status)) db.endAttempt(reference, paymentId, attempt);
  return payment;
}

/** The webhook calls this too. Nothing else marks an order as paid. */
function settle(payment) {
  const order = db.find(payment.reference);
  if (!order) throw new Error('No such order'); // the provider delivers again
  if (!['succeeded', 'partially_refunded', 'refunded'].includes(payment.status)) return;
  const ids = [payment.id, payment.transactionId].filter(Boolean); // one payment can have two ids
  const fits = isPaid(payment, order);
  if (fits && db.markPaid(order.reference, ids, payment.amount)) return;
  const now = db.find(order.reference);
  if (ids.some((id) => now.paidWith?.includes(id))) return; // the same payment again
  db.markUnresolved(order.reference); // another amount, a second payment, or a canceled order
  db.tellPerson(order.reference, payment.id, now.paidWith ? 'a second payment: return it' : fits ? `the order is ${now.status}` : 'another amount');
}

/** Every minute. `ship` gets the order number as its key, so that shipping twice does no harm. */
async function shipPaidOrders(ship) {
  for (const order of orders.values()) if (order.toShip && order.status === 'paid') await ship(order.reference).then(() => { order.toShip = false; }, () => {});
}

const press = (url) => globalThis.fetch(url, { method: 'POST', body: new URLSearchParams({ do: 'paid' }), redirect: 'manual' });
const first = await startPayment('o1');
payments = connect(); // the server restarts, and every key is forgotten
const second = await startPayment('o1');
assert.equal(second.nextAction.url, first.nextAction.url);
assert.equal(creates, 1);
await press(first.nextAction.url);
assert.deepEqual(await startPayment('o1'), { status: 'paid' });

const shipped = [];
await shipPaidOrders(async () => { throw new Error('the warehouse is down'); });
await shipPaidOrders(async (reference) => shipped.push(reference));
await shipPaidOrders(async (reference) => shipped.push(reference));
assert.deepEqual(shipped, ['o1']);

const others = await Promise.all([20000, 15000].map((amount, i) => payments.create({ amount, currency: 'SAR', reference: ['o2', 'o1'][i], returnUrl: 'https://shop.example' })));
for (const { id, nextAction } of others) { await press(nextAction.url); settle(await payments.retrieve(id)); }
assert.equal(db.find('o2').status, 'unresolved');
assert.deepEqual(forPeople.map(({ reason }) => reason), ['another amount', 'a second payment: return it']);
await practice.close();
```

## Points that are easy to miss

- **The key does not protect you for long.** The SDK remembers it for 24 hours. The default store is the memory of one process: a restart empties it, and it drops the oldest after 50,000 finished keys. With several servers pass a shared `store` to `new Payments`; the SDK repository has `examples/redis-store.mjs`. That still forgets after a day, so the look at `order.paymentId` stays.
- **A new try needs a new key.** After `failed`, `canceled` or `expired`, raise `attempt`. Keep the id of the old payment: some customers pay on an old page.
- **The amount of an order does not change once a payment was started.** Make a new order, or the old page takes the old amount.
- **`payment.id` names its provider** (`tap:chg_…`). Store it as it is, and keep the provider configured until its last refund is over.
- **The customer is handed over in three ways.** `redirect`: open `url`. `form`: post `fields` to `url` from the browser. `widget`: load `scriptUrl`, with `integrity` where it is given.
- **Buy now, pay later only reserves.** With Tabby and Tamara a finished payment is `authorized`. If the order is still open and the amount fits, call `payments.capture(payment.id, { idempotencyKey })` and settle with what it returns.

## Reserve now, take later

`create({ …, capture: false })`, then `capture(id, { amount?, idempotencyKey })` or `void(id, { idempotencyKey })`. Only where `authorize` is true for the provider: `npx bridrail-fintech describe-provider --provider tap`. Not every provider takes a part of the amount.

`generate_integration` with `authorize-capture` writes the whole of it. By hand, keep to this:

- The order goes from `open` to `reserved` to `capturing` to `paid`, each with a condition on the state before. Of two servers that take or release at once, one does.
- **Store what was captured** (`capturedAmount`). After 9000 of 15000, `isPaid(payment, order)` is false: compare with the 9000 you asked for. Refunds are measured against it too.
- A lost answer to reserving, taking or releasing makes the order `unresolved`, like a lost payment.
- Taking the money marks the order as paid and to ship. Do not leave that to somebody's memory.
