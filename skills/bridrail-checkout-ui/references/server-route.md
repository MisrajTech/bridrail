# The route

`checkoutRoute(payments, options)` returns a function from `Request` to `Response`. Mount it on a catch-all path, for GET and POST. This runs offline:

```js file=checkout-route.mjs run
import assert from 'node:assert/strict';
import { Payments } from 'bridrail-fintech';
import { checkoutRoute } from 'bridrail-fintech-checkout/server';

// `order` is what the checkout may see. What the shop keeps for itself stands beside it.
const rows = new Map([['4471', { order: { amount: 24900, currency: 'SAR', country: 'SA', version: 1, customer: { firstName: 'Noura', email: 'noura@example.com', phone: '+966500000000' } } }]]);
const forPeople = [];

const checkout = checkoutRoute(new Payments({ provider: 'mock' }), {
  url: 'https://shop.example/api/checkout',                 // where it is mounted, as the outside world sees it
  resultUrl: (id) => `https://shop.example/orders/${id}`,   // the page with the element
  // Check here that the order belongs to whoever sent `request`. It is absent when a webhook or a job asks.
  order: (id, request) => structuredClone(rows.get(id)?.order),
  save: (id, { attempts, status, before, payment, paidAgain }, was) => {
    const row = rows.get(id);
    if (row.order.version !== was.version) return false;    // somebody else wrote: it is read again
    // All of this is one transaction. Nothing is shipped here.
    if (status === 'paid' && before !== 'paid') Object.assign(row, { toShip: true, paidWith: [payment.id, payment.transactionId], capturedAmount: payment.amount });
    row.order = { ...row.order, attempts, status, version: was.version + 1 };
    for (const extra of paidAgain ?? []) forPeople.push(`return ${extra.id}`);
    if (status === 'unresolved' && before !== 'unresolved') forPeople.push(`look at order ${id}`);
    return true;
  },
});

/** A job, every minute. If it fails, the order stays on the list. `ship` has to be safe to repeat. */
async function shipPaidOrders(ship) {
  for (const [id, row] of rows) if (row.toShip && row.order.status === 'paid') await ship(id).then(() => { row.toShip = false; }, () => {});
}

const get = (path) => checkout(new Request(`https://shop.example/api/checkout/${path}`));
assert.equal((await (await get('session?order=4471')).json()).status, 'open');
const pay = await checkout(new Request('https://shop.example/api/checkout/pay', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ order: '4471', method: 'card', locale: 'ar' }) }));
assert.equal((await pay.json()).next.type, 'redirect');
assert.equal((await get('return?order=4471')).status, 303);  // the customer comes back
assert.deepEqual(await (await get('status?order=4471')).json(), { status: 'paid' });

const shipped = [];
await shipPaidOrders(async () => { throw new Error('the warehouse is down'); });
for (let i = 0; i < 2; i += 1) await shipPaidOrders(async (id) => shipped.push(id));
assert.deepEqual(shipped, ['4471']);
```

## With SQL

```ts
save: async (id, { attempts, status, before, payment }, was) => {
  const paid = status === 'paid' && before !== 'paid';
  const { rowCount } = await db.query(
    `UPDATE orders SET attempts = $2, status = $3, version = version + 1, to_ship = to_ship OR $5,
            paid_with = COALESCE($6, paid_with), captured_amount = COALESCE($7, captured_amount)
     WHERE id = $1 AND version = $4`,
    [id, JSON.stringify(attempts), status, was.version, paid, paid ? payment?.id : null, paid ? payment?.amount : null]);
  return rowCount === 1;
}
```

Write `paidAgain` and a turn to `unresolved` to the list for people in the same transaction. `save` may be called again for an order that is paid. Only the turn to paid sets `to_ship`.

**Why not ship in `save`:** the checkout calls it with `before: 'open'` once. If it wrote the order as paid and then failed to ship, every later call says `before: 'paid'`, and the goods never leave.

## Mounting it

| Framework | How |
| --- | --- |
| Next.js | `app/api/checkout/[...path]/route.ts` with `export const GET = checkout; export const POST = checkout;` |
| Hono | `app.on(['GET', 'POST'], '/api/checkout/*', (c) => checkout(c.req.raw))` |
| Express, node:http | Above `express.json()`. Turn the request into a web `Request` with the untouched body. `generate_integration` writes this part |

## Webhooks

They arrive below the same route, at `…/webhook/<provider>`. Most providers are told with each payment. For Moyasar, Paylink, Tabby, Tamara and Al Rajhi the person enters that address in the provider's dashboard.

## What `status` means

`open`, `processing`, `paid`, `failed`, `unresolved`, `refunded`. `unresolved`: nobody knows whether money moved, or it was another amount. Nobody may try again until a person has looked.

PayTabs, ClickPay, HyperPay, iyzico, MyFatoorah, Thawani and Al Rajhi never report a refund. `refunded` comes only for refunds that the SDK made and still remembers. Record refunds with the order yourself, and do not show the checkout for a refunded order.
