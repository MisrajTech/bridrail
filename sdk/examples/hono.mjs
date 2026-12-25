// Hono on Node.js. The same route object works on Bun and Deno. npm install hono @hono/node-server
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { isPaid, Payments } from 'bridrail-fintech';
import { webhookRoute } from 'bridrail-fintech/web';

const payments = new Payments();
const orders = new Map([['1001', { amount: 15000, currency: 'SAR', paid: false }]]); // your database

export const app = new Hono();
app.post('/orders/:number/pay', async (c) => {
  const reference = c.req.param('number');
  const { amount, currency } = orders.get(reference); // from your own order, never from the browser
  const payment = await payments.create({ amount, currency, reference, returnUrl: 'https://shop.example/thanks', idempotencyKey: reference });
  return c.json({ id: payment.id, nextAction: payment.nextAction });
});

const receive = webhookRoute(payments, async (event) => {
  const order = orders.get(event.payment?.reference);
  if (event.type === 'payment.succeeded' && isPaid(event.payment, order)) order.paid = true;
});
app.post('/webhooks/:provider', (c) => receive(c.req.raw));
app.get('/orders/:number', (c) => c.json(orders.get(c.req.param('number'))));

if (process.argv[1] === import.meta.filename) serve({ fetch: app.fetch, port: Number(process.env.PORT ?? 3000) });
