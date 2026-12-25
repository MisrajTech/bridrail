// npm install express bridrail-fintech
import express from 'express';
import { Payments, isPaymentError } from 'bridrail-fintech';

const payments = new Payments({ provider: process.env.PAYMENT_PROVIDER ?? 'mock' });
export const app = express();

// Signatures cover the exact bytes, so this route takes the raw body. Keep it above express.json().
app.post('/webhooks/:provider', express.raw({ type: '*/*' }), async (request, response) => {
  await payments.webhooks.handle({ provider: request.params.provider, body: request.body, headers: request.headers, url: request.originalUrl }, async (event) => {
    console.log(event.type, event.payment?.reference ?? event.refund?.paymentId);
  });
  response.sendStatus(200);
});

app.use(express.json());
app.post('/checkout', async (request, response) => {
  // Take the amount from your own order, never from the browser.
  const order = { amount: 15000, currency: 'SAR', reference: String(request.body.orderId) };
  const payment = await payments.create({ ...order, idempotencyKey: order.reference, returnUrl: 'https://shop.example/return' });
  response.status(201).json({ id: payment.id, nextAction: payment.nextAction });
});

app.use((error, _request, response, next) => {
  if (!isPaymentError(error)) return next(error);
  response.status(error.code === 'invalid_webhook' ? 401 : 502).json({ code: error.code });
});

if (process.argv[1] === import.meta.filename) app.listen(3000, () => console.log('http://localhost:3000'));
