import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Payments, type CreatePaymentRequest, type PaymentError } from '../src/index.ts';
import { fakeFetch, type FakeReply } from '../src/testing/index.ts';
import tabbyFixture, { payment } from './fixtures/tabby.ts';
import tamaraFixture, { order, token } from './fixtures/tamara.ts';
import { instalmentOrder } from './fixtures/shared/instalments.ts';

const open = (fixture: typeof tabbyFixture, replies: FakeReply[], more: Record<string, string> = {}, environment: 'sandbox' | 'production' = 'sandbox') => {
  const fetch = fakeFetch(...replies);
  return { fetch, payments: new Payments({ provider: fixture.connector.id, credentials: { ...fixture.credentials, ...more }, environment, fetch, sleep: async () => {} }) };
};
const code = (expected: string, text = /./) => (error: unknown) => { assert.equal((error as PaymentError).code, expected, String(error)); assert.match((error as Error).message, text); return true; };
const tabbyId = 'tabby:8f3a1b9e-1111-4222-8333-444455556666';
const tamaraId = 'tamara:1a2b3c4d-1111-4222-8333-444455556666';
const path = (url: string) => new URL(url).pathname;

describe('buy now, pay later', () => {
  it('says what it needs before anyone is contacted', async () => {
    for (const fixture of [tabbyFixture, tamaraFixture]) {
      const { fetch, payments } = open(fixture, []);
      await assert.rejects(payments.create({ amount: 15000, currency: 'SAR', reference: 'r', returnUrl: 'https://shop.example/r', items: [] }), (error: PaymentError) => code('invalid_request')(error) && error.missing!.includes('items') && error.missing!.includes('customer.registeredAt'));
      const { afterCheckout, wouldSend } = await payments.simulate(instalmentOrder);
      assert.match(afterCheckout!, /authorized/);
      assert.equal(wouldSend!.method, 'POST');
      assert.equal(fetch.calls.length, 0);
    }
  });
  it('is chosen by payment method like any other', async () => {
    const payments = new Payments({ providers: { moyasar: { credentials: { secretKey: 'sk_test_1' } }, tabby: { credentials: tabbyFixture.credentials }, tamara: { credentials: tamaraFixture.credentials } } });
    assert.deepEqual((await payments.route({ ...instalmentOrder, paymentMethod: 'tamara' })).candidates, ['tamara']);
    assert.deepEqual((await payments.route({ ...instalmentOrder, paymentMethod: 'tabby' })).candidates, ['tabby']);
    assert.deepEqual((await payments.route({ ...instalmentOrder, paymentMethod: 'mada' })).candidates, ['moyasar']);
  });
  it('never takes money by looking', async () => {
    const tabby = open(tabbyFixture, [{ json: payment('AUTHORIZED') }]);
    assert.equal((await tabby.payments.retrieve(tabbyId)).status, 'authorized');
    const tamara = open(tamaraFixture, [{ json: order('approved') }]);
    assert.equal((await tamara.payments.retrieve(tamaraId)).status, 'authorized');
    assert.deepEqual([tabby.fetch.calls.map(({ method }) => method), tamara.fetch.calls.map(({ method }) => method)], [['GET'], ['GET']]);
  });
});

describe('tabby', () => {
  it('sends the whole order to the host of the region', async () => {
    const { fetch, payments } = open(tabbyFixture, tabbyFixture.created);
    await payments.create({ ...instalmentOrder, shipping: { city: 'Jeddah' }, locale: 'ar' });
    const [call] = fetch.calls;
    assert.equal(call!.url, 'https://api.tabby.sa/api/v2/checkout');
    assert.deepEqual(call!.json, {
      payment: {
        amount: '150.00', currency: 'SAR', description: 'Order 123', buyer: { name: 'Noura Alqahtani', email: 'noura@example.com', phone: '+966501234567' }, shipping_address: { city: 'Jeddah', address: 'King Fahd Road', zip: '12211' },
        order: { reference_id: 'order-123', tax_amount: '19.57', shipping_amount: '15.00', items: [{ title: 'Kettle', quantity: 2, unit_price: '67.50', category: 'Home', reference_id: 'SKU-1', product_url: 'https://shop.example/p/1' }] },
        buyer_history: { registered_since: '2025-03-01T00:00:00.000Z', loyalty_level: 4 }, meta: { order_id: 'order-123' },
      },
      lang: 'ar', merchant_code: 'shop_sa', merchant_urls: { success: 'https://shop.example/return', cancel: 'https://shop.example/return', failure: 'https://shop.example/return' },
    });
    const emirates = open(tabbyFixture, tabbyFixture.created, { region: 'AE' });
    await assert.rejects(emirates.payments.create(instalmentOrder), code('unsupported_operation', /takes AED in AE/));
    await emirates.payments.create({ ...instalmentOrder, currency: 'AED' });
    assert.equal(new URL(emirates.fetch.calls[0]!.url).host, 'api.tabby.ai');
    await assert.rejects(open(tabbyFixture, []).payments.create({ ...instalmentOrder, items: [{ name: 'x', quantity: 1, unitAmount: 1 }] }), code('unsupported_operation', /category/));
  });
  it('gives the reason when Tabby says no, and says nothing was taken', async () => {
    const rejected = { json: { id: 's', status: 'rejected', payment: payment('REJECTED'), configuration: { products: { installments: { is_available: false, rejection_reason: 'order_amount_too_high' } }, available_products: {} } } };
    await assert.rejects(open(tabbyFixture, [rejected]).payments.create(instalmentOrder), (error: PaymentError) => code('declined', /above what Tabby allows/)(error) && error.outcome === 'not_processed' && error.providerCode === 'order_amount_too_high');
  });
  it('captures, voids and refunds', async () => {
    const closed = payment('CLOSED', [{ id: 'cap', amount: '150.00', reference_id: 'k' }]);
    const capture = open(tabbyFixture, [{ json: payment('AUTHORIZED') }, { json: closed }]);
    assert.equal((await capture.payments.capture(tabbyId, { idempotencyKey: 'k' })).status, 'succeeded');
    assert.deepEqual([path(capture.fetch.calls[1]!.url), capture.fetch.calls[1]!.json], ['/api/v2/payments/8f3a1b9e-1111-4222-8333-444455556666/captures', { amount: '150.00', reference_id: 'k' }]);
    await assert.rejects(open(tabbyFixture, [{ json: payment('AUTHORIZED') }]).payments.capture(tabbyId, { amount: 100 }), code('unsupported_operation'));
    const release = open(tabbyFixture, [{ json: payment('AUTHORIZED') }, { json: payment('CLOSED') }]);
    assert.equal((await release.payments.void(tabbyId)).status, 'voided');
    assert.match(release.fetch.calls[1]!.url, /\/close$/);

    const refunded = { ...closed, refunds: [{ id: 'other', amount: '10.00', reference_id: 'x' }, { id: 'ref-7', amount: '50.00', reference_id: 'r1' }] };
    const back = open(tabbyFixture, [{ json: closed }, { json: refunded }, { json: refunded }]);
    const refund = await back.payments.refund({ paymentId: tabbyId, amount: 5000, idempotencyKey: 'r1' });
    assert.match(refund.id, /\.ref-7$/);
    assert.equal((await back.payments.retrieveRefund(refund)).amount, 5000);
    await assert.rejects(open(tabbyFixture, [{ json: closed }, { json: closed }]).payments.refund({ paymentId: tabbyId }), code('ambiguous_outcome'));
  });
  it('keeps test and live keys apart', async () => {
    await assert.rejects(open(tabbyFixture, [], {}, 'production').payments.describe('tabby'), code('configuration_error', /test key/));
    await assert.rejects(open(tabbyFixture, [], { secretKey: 'sk_0190-live' }).payments.describe('tabby'), code('configuration_error', /live key/));
  });
  it('tells a new refund on the same payment from a repeated webhook', async () => {
    const event = (refunds: object[]) => ({ body: JSON.stringify({ id: 'p', status: 'closed', captures: [{}], refunds }), headers: { 'x-auth-key': 'tabby-webhook-secret' } });
    const reply = { json: payment('CLOSED', [{ amount: '150.00' }]) };
    const { payments } = open(tabbyFixture, [reply, reply, reply]);
    const ids = [];
    for (const refunds of [[], [], [{}]]) ids.push((await payments.webhooks.verify(event(refunds))).id);
    assert.equal(ids[0], ids[1]);
    assert.notEqual(ids[1], ids[2]);
  });
});

describe('tamara', () => {
  it('sends the order as Tamara describes it', async () => {
    const { fetch, payments } = open(tamaraFixture, tamaraFixture.created);
    await payments.create(instalmentOrder);
    const { url, json } = fetch.calls[0]!;
    assert.equal(url, 'https://api-sandbox.tamara.co/checkout');
    assert.deepEqual([json.total_amount, json.tax_amount, json.shipping_amount, json.country_code, json.locale], [{ amount: 150, currency: 'SAR' }, { amount: 19.57, currency: 'SAR' }, { amount: 15, currency: 'SAR' }, 'SA', 'en_US']);
    assert.deepEqual(json.items, [{ name: 'Kettle', quantity: 2, reference_id: 'SKU-1', sku: 'SKU-1', type: 'Home', unit_price: { amount: 67.5, currency: 'SAR' }, total_amount: { amount: 135, currency: 'SAR' }, item_url: 'https://shop.example/p/1' }]);
    assert.deepEqual(json.risk_assessment, { is_premium_customer: false, account_creation_date: '01-03-2025', total_order_count: 4, date_first_paid: null, date_last_paid: null });
    await assert.rejects(open(tamaraFixture, []).payments.create({ ...instalmentOrder, currency: 'KWD' }), code('unsupported_operation', /takes SAR for SA/));
    const live = open(tamaraFixture, tamaraFixture.created, {}, 'production');
    await live.payments.create(instalmentOrder as CreatePaymentRequest);
    assert.equal(new URL(live.fetch.calls[0]!.url).host, 'api.tamara.co');
  });
  it('authorises an approved order before capturing it, and only then', async () => {
    const captured = { json: { order_id: 'x', capture_id: 'c', status: 'fully_captured', captured_amount: { amount: 150, currency: 'SAR' } } };
    const approved = open(tamaraFixture, [{ json: order('approved') }, { json: { status: 'authorised' } }, captured]);
    const result = await approved.payments.capture(tamaraId);
    assert.deepEqual([result.id, result.status, result.amount, result.reference], [tamaraId, 'succeeded', 15000, 'order-123']);
    assert.deepEqual(approved.fetch.calls.map(({ url }) => path(url).replace(/[0-9a-f-]{36}/, 'ID')), ['/orders/ID', '/orders/ID/authorise', '/payments/capture']);
    const authorised = open(tamaraFixture, [{ json: order('authorised') }, captured]);
    await authorised.payments.capture(tamaraId);
    assert.equal(authorised.fetch.calls.length, 2);
  });
  it('cancels what was not captured, and keeps a captured part as paid', async () => {
    const { fetch, payments } = open(tamaraFixture, [{ json: order('authorised') }, { json: { order_id: 'x', cancel_id: 'c', status: 'canceled' } }, { json: order('canceled', 40) }]);
    assert.equal((await payments.void(tamaraId)).status, 'voided');
    assert.deepEqual(fetch.calls[1]!.json, { total_amount: { amount: 150, currency: 'SAR' } });
    const part = await payments.retrieve(tamaraId);
    assert.deepEqual([part.status, part.amount], ['succeeded', 4000]);
  });
  it('refuses tokens that are expired, unsigned or in another algorithm', async () => {
    const secret = 'tamara-notification-token';
    const body = JSON.stringify({ order_id: 'x', event_type: 'order_approved' });
    const verify = (jwt: string, url = '') => open(tamaraFixture, [{ json: order('approved') }]).payments.webhooks.verify({ body, headers: url ? {} : { authorization: `Bearer ${jwt}` }, url });
    assert.equal((await verify(token(secret, { exp: Math.floor(Date.now() / 1000) + 60 }))).type, 'payment.authorized');
    assert.equal((await verify('', `/hook?tamaraToken=${token(secret)}`)).type, 'payment.authorized');
    const unsigned = `${token(secret, {}, { alg: 'none' }).split('.').slice(0, 2).join('.')}.`;
    for (const bad of [token(secret, { exp: 1 }), token('another'), token(secret, {}, { alg: 'none' }), unsigned, 'a.b.c', '']) await assert.rejects(verify(bad), code('invalid_webhook'));
  });
});
