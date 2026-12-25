// Fastify. npm install fastify
import Fastify from 'fastify';
import { isPaid, Payments } from 'bridrail-fintech';
import { webhookHandler } from 'bridrail-fintech/web';

const payments = new Payments();
const orders = new Map([['1001', { amount: 15000, currency: 'SAR', paid: false }]]); // your database

export const app = Fastify();
app.post('/orders/:number/pay', async (request) => {
  const reference = request.params.number;
  const { amount, currency } = orders.get(reference); // from your own order, never from the browser
  const payment = await payments.create({ amount, currency, reference, returnUrl: 'https://shop.example/thanks', idempotencyKey: reference });
  return { id: payment.id, nextAction: payment.nextAction };
});
app.get('/orders/:number', async (request) => orders.get(request.params.number));

// A scope of its own, where nothing parses the body before the signature is checked.
app.register(async (scope) => {
  scope.removeAllContentTypeParsers();
  scope.addContentTypeParser('*', (_request, _body, done) => done(null));
  const receive = webhookHandler(payments, async (event) => {
    const order = orders.get(event.payment?.reference);
    if (event.type === 'payment.succeeded' && isPaid(event.payment, order)) order.paid = true;
  });
  scope.post('/webhooks/:provider', async (request, reply) => { reply.hijack(); await receive(request.raw, reply.raw); });
});

if (process.argv[1] === import.meta.filename) await app.listen({ port: Number(process.env.PORT ?? 3000) });
