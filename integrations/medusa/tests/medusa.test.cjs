// The provider inside Medusa's real payment module, on a real PostgreSQL, with the practice providers of the SDK.
//   DB_HOST=127.0.0.1 DB_PORT=5432 DB_USERNAME=postgres DB_PASSWORD=… npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
// Medusa's runner expects Jest's names.
Object.assign(globalThis, { describe: test.describe, it: test.it, beforeAll: test.before, afterAll: test.after, beforeEach: test.beforeEach, afterEach: test.afterEach });
const { moduleIntegrationTestRunner } = require('@medusajs/test-utils');
const { Modules } = require('@medusajs/framework/utils');

const shop = { lose: undefined, creates: 0, refunds: 0, heard: [] };
/** Sends to whichever practice provider is running, and can lose an answer after the work is done. */
const send = async (url, init) => {
  const answer = await shop.simulator.fetch(url, init);
  if (init?.method === 'POST' && String(url).endsWith('/invoices')) shop.creates += 1;
  if (String(url).endsWith('/refund')) shop.refunds += 1;
  if (shop.lose && shop.lose.test(String(url))) { shop.lose = undefined; throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); }
  return answer;
};
const press = (url, what = 'paid') => fetch(url, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ do: what }) });
const until = async (done) => { for (let tries = 0; tries < 60 && !done(); tries += 1) await new Promise((next) => { setTimeout(next, 50); }); };

test.before(async () => {
  const { startSimulator } = await import('bridrail-fintech/testing');
  shop.simulator = await startSimulator(0, { webhooks: { moyasar: { url: 'http://shop.test/hook', secret: 'practice-secret' } }, deliver: async (_, init) => { shop.heard.push(init); return new Response(null, { status: 200 }); } });
});
test.after(() => shop.simulator.close());

moduleIntegrationTestRunner({
  moduleName: Modules.PAYMENT,
  resolve: join(require.resolve('@medusajs/payment'), '../..'),
  moduleOptions: { providers: [{ resolve: join(__dirname, '../dist/index.js'), id: 'bridrail', options: {
    returnUrl: 'https://shop.example/checkout/return',
    payments: { providers: { moyasar: { credentials: { secretKey: 'sk_test_practice', webhookSecret: 'practice-secret' } } }, fetch: send },
  } }] },
  testSuite: ({ service }) => {
    const id = 'pp_bridrail_bridrail';
    const open = async (amount = 150, currency_code = 'sar', data = {}) => {
      const collection = await service.createPaymentCollections({ currency_code, amount });
      return service.createPaymentSession(collection.id, { provider_id: id, amount, currency_code, data, context: { customer: { id: 'c', email: 'noura@example.com', first_name: 'Noura' } } });
    };
    const paid = async (amount, currency) => { const session = await open(amount, currency); await press(session.data.next.url); return service.authorizePaymentSession(session.id, {}); };

    it('takes a payment once, in minor units', async () => {
      const session = await open(1.25, 'kwd');
      assert.deepEqual([session.data.amount, session.data.currency, session.status, session.data.reference], [1250, 'KWD', 'requires_more', session.id]);
      await assert.rejects(service.authorizePaymentSession(session.id, {}), /not authorized/, 'nobody has paid yet');
      await press(session.data.next.url);
      const payment = await service.authorizePaymentSession(session.id, {});
      const [again] = await Promise.all([service.authorizePaymentSession(session.id, {})]);
      assert.equal(again.id, payment.id);
      const [collection] = await service.listPaymentCollections({ id: session.payment_collection_id });
      assert.deepEqual([collection.status, Number(collection.captured_amount)], ['completed', 1.25]);
    });

    it('refuses an amount the currency does not have', async () => { await assert.rejects(open(1.005, 'sar'), /not an amount/); });

    it('does not take what a browser wrote for true', async () => {
      const first = await paid(150);
      const session = await open(150, 'sar', { id: first.data.id, reference: first.data.reference });
      assert.notEqual(session.data.id, first.data.id, 'what the shopper sent is written over');
      await assert.rejects(service.updatePaymentSession({ id: session.id, amount: 150, currency_code: 'sar', data: { ...first.data } }).then(() => service.authorizePaymentSession(session.id, {})), /another order|not authorized/);
    });

    it('declines', async () => {
      const session = await open();
      await press(session.data.next.url, 'declined');
      await assert.rejects(service.authorizePaymentSession(session.id, {}), /not authorized/);
    });

    it('does not drop a session that was paid', async () => {
      const session = await open();
      await press(session.data.next.url);
      await assert.rejects(service.deletePaymentSession(session.id), /Complete the cart/);
      const other = await open();
      const changed = await service.updatePaymentSession({ id: other.id, amount: 200, currency_code: 'sar', data: other.data });
      assert.equal(changed.data.amount, 20000);
      assert.notEqual(changed.data.id, other.data.id);
      await service.deletePaymentSession(other.id);
    });

    it('returns money once, even when the answer is lost', async () => {
      const payment = await paid(150);
      shop.refunds = 0;
      await service.refundPayment({ payment_id: payment.id, amount: 50 });
      shop.lose = /\/refund$/;
      await assert.rejects(service.refundPayment({ payment_id: payment.id, amount: 20 }), /may have moved/);
      // The admin tries again. Medusa has forgotten the first try, and the provider has not.
      const after = await service.refundPayment({ payment_id: payment.id, amount: 20 });
      assert.deepEqual([shop.refunds, after.data.refunded, after.refunds.length], [2, 7000, 2]);
      await assert.rejects(service.refundPayment({ payment_id: payment.id, amount: 100 }), /cannot refund more/);
    });

    it('checks the webhook, and names the session', async () => {
      const session = await open();
      shop.heard.length = 0;
      await press(session.data.next.url);
      await until(() => shop.heard.length > 0);
      const [{ body, headers }] = shop.heard;
      const told = (rawData) => service.getWebhookActionAndData({ provider: 'bridrail_bridrail', payload: { data: {}, rawData, headers } });
      const heard = await told(Buffer.from(body));
      assert.deepEqual([heard.action, heard.data.session_id, Number(heard.data.amount.numeric ?? heard.data.amount)], ['captured', session.id, 150]);
      assert.equal((await told(JSON.parse(JSON.stringify(Buffer.from(body))))).action, 'captured', 'after a queue');
      assert.equal((await told(Buffer.from(body.replace('practice-secret', 'forged-secret-1')))).action, 'not_supported', 'a forged one');
    });
  },
});
