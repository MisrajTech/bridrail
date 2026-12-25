// Demo 1: a developer changes provider without changing the application.
//
//   node examples/demos/1-switch-provider.mjs
//
// `checkout` below is the application. Between runs only environment variables change. Provider answers are
// prepared in the shape of each provider's documentation, so nobody is contacted and no account is needed.
import assert from 'node:assert/strict';
import { payment } from 'bridrail-fintech';

/** The application. It names no provider and never will. */
async function checkout(order) {
  const created = await payment({ ...order, idempotencyKey: order.reference });
  return { provider: created.provider, id: created.id, status: created.status, sendCustomerTo: created.nextAction.url };
}

const order = {
  amount: 15000, currency: 'SAR', reference: 'order_123', returnUrl: 'https://shop.example/return', webhookUrl: 'https://shop.example/webhooks',
  customer: { firstName: 'Noura', lastName: 'Alqahtani', email: 'noura@example.com', phone: '+966501234567' }, billing: { line1: 'King Fahd Road', city: 'Riyadh', country: 'SA' },
};

const configurations = [
  { PAYMENT_PROVIDER: 'moyasar', MOYASAR_SECRET_KEY: 'sk_test_demo' },
  { PAYMENT_PROVIDER: 'tap', TAP_SECRET_KEY: 'sk_test_demo' },
  { PAYMENT_PROVIDER: 'paytabs', PAYTABS_SERVER_KEY: 'demo-server-key', PAYTABS_PROFILE_ID: '70303', PAYTABS_REGION: 'SA' },
  { PAYMENT_PROVIDER: 'noon', NOON_API_KEY: 'demo-api-key', NOON_BUSINESS_ID: 'shop', NOON_APPLICATION_ID: 'web', NOON_REGION: 'SA' },
];
const answers = {
  'api.moyasar.com': { id: 'inv-1', status: 'initiated', amount: 15000, currency: 'SAR', url: 'https://checkout.moyasar.com/invoices/inv-1', metadata: { reference: 'order_123' }, payments: [] },
  'api.tap.company': { id: 'chg_1', status: 'INITIATED', amount: 150, currency: 'SAR', transaction: { url: 'https://checkout.payments.tap.company?token=t1' }, reference: { order: 'order_123' } },
  'secure.paytabs.sa': { tran_ref: 'TST1', cart_id: 'order_123', cart_currency: 'SAR', cart_amount: '150.00', redirect_url: 'https://secure.paytabs.sa/payment/page/1' },
  'api-test.sa.noonpayments.com': { resultCode: 0, result: { order: { id: 1428508, status: 'INITIATED', amount: 150, currency: 'SAR', reference: 'order_123' }, checkoutData: { postUrl: 'https://pay-test.sa.noonpayments.com/en/default/index?info=1' } } },
};
const sent = [];
const fetch = async (url, { body }) => { const { host } = new URL(url); sent.push({ host, body }); return Response.json(answers[host]); };

const program = checkout.toString();
const results = [];
for (const variables of configurations) {
  Object.assign(process.env, variables);
  payment.configure({ fetch });
  results.push({ ...await checkout(order), changed: Object.keys(variables).join(', ') });
  for (const name of Object.keys(variables)) delete process.env[name];
}

console.table(results);
assert.deepEqual(results.map(({ provider }) => provider), configurations.map((variables) => variables.PAYMENT_PROVIDER));
assert.equal(new Set(sent.map(({ host }) => host)).size, configurations.length);
assert.equal(new Set(sent.map(({ body }) => body)).size, configurations.length, 'each provider got its own format');
assert.equal(checkout.toString(), program);
console.log(`${results.length} providers, one application, no code changed between them.`);
