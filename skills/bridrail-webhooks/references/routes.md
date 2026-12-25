# Routes

| Framework | Route |
| --- | --- |
| Next.js, SvelteKit, Remix, Astro | `app/api/webhooks/[provider]/route.ts` with `export const POST = webhookRoute(payments, onEvent);` |
| Hono | `app.post('/webhooks/:provider', (c) => receive(c.req.raw))` with `const receive = webhookRoute(payments, onEvent);` |
| Express | `app.post('/webhooks/:provider', webhookHandler(payments, onEvent));` **above** `app.use(express.json())` |
| Fastify | In a scope of its own that calls `scope.removeAllContentTypeParsers()` and adds one that reads nothing: `reply.hijack(); await receive(request.raw, reply.raw);` with `const receive = webhookHandler(payments, onEvent);` |
| NestJS | `webhookHandler(payments, onEvent)(request, response)` in the controller, and `rawBody: true` in `NestFactory.create` |
| node:http | `webhookHandler(payments, onEvent)(request, response)` |

This runs offline and shows every case:

```js file=webhook-route.mjs run
import assert from 'node:assert/strict';
import { isPaid, Payments } from 'bridrail-fintech';
import { signMockWebhook } from 'bridrail-fintech/testing';
import { webhookRoute } from 'bridrail-fintech/web';

const payments = new Payments({ provider: 'mock' });
const orders = new Map(['o1', 'o2'].map((reference) => [reference, { amount: 15000, currency: 'SAR', status: 'open' }])); // your database
const forPeople = [];

/** The return page calls this too. */
async function settle(payment) {
  const order = orders.get(payment.reference);
  if (!order) throw new Error('No such order'); // 500: the webhook was faster than the database, and comes again
  const ids = [payment.id, payment.transactionId].filter(Boolean);
  const fits = isPaid(payment, order);
  if (fits && ['open', 'unresolved'].includes(order.status)) { // in SQL: one UPDATE with this condition
    Object.assign(order, { status: 'paid', paidWith: ids, capturedAmount: payment.amount, toShip: true }); // a worker ships
    return;
  }
  if (ids.some((id) => order.paidWith?.includes(id))) return; // the same payment, in another event
  if (order.status === 'open') order.status = 'unresolved'; // another amount: nobody pays again until a person has looked
  forPeople.push(payment.id); // a table, with (reference, payment_id) unique
}

const POST = webhookRoute(payments, async (event) => {
  if (event.type === 'payment.succeeded') await settle(event.payment);
});
const deliver = async (body, headers = signMockWebhook(body)) => (await POST(new Request('https://shop.example/webhooks/mock', { method: 'POST', headers, body }))).status;
const pay = async (reference, amount) => (await payments.create({ amount, currency: 'SAR', reference })).id;
const event = (id, paymentId) => JSON.stringify({ id, paymentId });

const paid = await pay('o1', 15000);
assert.equal(await deliver(event('evt-1', paid), signMockWebhook('another body')), 401);
assert.equal(await deliver(event('evt-1', paid), {}), 401);
assert.equal(orders.get('o1').status, 'open');
for (const id of ['evt-1', 'evt-1', 'evt-2']) assert.equal(await deliver(event(id, paid)), 200);
assert.deepEqual([orders.get('o1').status, orders.get('o1').toShip, forPeople.length], ['paid', true, 0]);

const wrong = await pay('o2', 20000);
assert.equal(await deliver(event('evt-3', wrong)), 200); // a new delivery would change nothing
assert.deepEqual([orders.get('o2').status, orders.get('o2').toShip, forPeople], ['unresolved', undefined, [wrong]]);
console.error = () => {}; // the helper logs the next one
assert.equal(await deliver(event('evt-4', await pay('unknown', 15000))), 500);
```

## Without the helpers

`payments.webhooks.handle({ provider, body, headers, url }, handler)`. `body` is the text or bytes as they arrived. Pass `url` too: Paymob signs in the query string. `payments.webhooks.verify(input)` only checks, and runs nothing.

## Behind the HTTP gateway

Applications in other languages receive webhooks from the gateway in the shared form. Check `x-bridrail-signature: t=<seconds>,v1=<hex>`, the HMAC-SHA256 of `<t>.<body>` with your `WEBHOOK_FORWARD_SECRET`.
