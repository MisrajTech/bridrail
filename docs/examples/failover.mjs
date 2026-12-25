// What the picture in the README shows, done by the real router. Offline: every answer is prepared, and no provider
// is contacted. Install bridrail-fintech from vendor/ in a folder of your own, copy this file there, and run it.
import { Payments } from 'bridrail-fintech';
import { fakeFetch } from 'bridrail-fintech/testing';

const credentials = { secretKey: 'sk_test_example' }; // invented
const accepts = { json: { id: 'chg_1', status: 'INITIATED', amount: 150, currency: 'SAR', transaction: { url: 'https://pay.example/chg_1' }, reference: { order: 'order-1001' } } };

async function run(title, ...answers) {
  const fetch = fakeFetch(...answers);
  const payments = new Payments({ providers: { moyasar: { credentials }, tap: { credentials } }, fetch });
  const request = { amount: 15000, currency: 'SAR', reference: 'order-1001', idempotencyKey: 'order-1001', returnUrl: 'https://shop.example/return', customer: { firstName: 'Noura', email: 'noura@example.com' } };
  const result = await payments.create(request).then((payment) => `${payment.provider} created the payment`, (error) => `${error.code}, nobody else was asked`);
  console.log(`${title}: ${fetch.calls.map(({ url }) => new URL(url).host).join(', ')} -> ${result}`);
}

const refused = { error: 'refused' };
await run('refused three times', refused, refused, refused, accepts); // nothing was processed, so moving on is safe
await run('answer lost', { error: 'timeout' }, accepts); // the money may have moved, so the router stops
