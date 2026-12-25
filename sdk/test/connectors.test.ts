// What each connector puts on the wire, and the provider-specific behaviour the shared suite cannot know.
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { describe, it } from 'node:test';
import { Payments, isPaid, type CreatePaymentRequest, type PaymentsOptions } from '../src/index.ts';
import { apsSignature } from '../src/connectors/aps.ts';
import { oppwaStatus } from '../src/connectors/hyperpay.ts';
import { paymobSignedText } from '../src/connectors/paymob.ts';
import { fakeFetch, type ConformanceFixture, type FakeReply } from '../src/testing/index.ts';
import * as fx from './fixtures.ts';

function setup(fixture: ConformanceFixture, replies: FakeReply[], options: Partial<PaymentsOptions> = {}) {
  const fetch = fakeFetch(...replies);
  return { fetch, payments: new Payments({ provider: fixture.connector.id, credentials: fixture.credentials, fetch, sleep: async () => {}, ...options }) };
}
const create = async (fixture: ConformanceFixture, extra: Partial<CreatePaymentRequest> = {}, options: Partial<PaymentsOptions> = {}) => {
  const { fetch, payments } = setup(fixture, fixture.created, options);
  const payment = await payments.create({ ...fixture.request, ...extra });
  return { call: fetch.calls[0]!, payment, payments };
};

describe('amounts on the wire', () => {
  const cases: [string, ConformanceFixture, Partial<CreatePaymentRequest>, (call: any) => unknown, unknown][] = [
    ['Moyasar takes minor units', fx.moyasarFixture, {}, (c) => c.json.amount, 15000],
    ['Tap takes decimals, two for SAR', fx.tapFixture, { amount: 15050 }, (c) => c.json.amount, 150.5],
    ['Tap takes decimals, three for KWD', fx.tapFixture, { amount: 15050, currency: 'KWD' }, (c) => c.json.amount, 15.05],
    ['PayTabs takes decimal text', fx.paytabsFixture, { amount: 15050 }, (c) => c.json.cart_amount, '150.50'],
    ['HyperPay takes decimal text', fx.hyperpayFixture, { amount: 15050 }, (c) => c.form.amount, '150.50'],
    ['MyFatoorah takes decimals', fx.myfatoorahFixture, { amount: 1250 }, (c) => c.json.Order.Amount, 1.25],
    ['Paymob takes minor units', fx.paymobFixture, {}, (c) => c.json.amount, 15000],
    ['Checkout.com takes minor units', fx.checkoutFixture, {}, (c) => c.json.amount, 15000],
    ['iyzico takes decimal text', fx.iyzicoFixture, { amount: 15050 }, (c) => [c.json.price, c.json.paidPrice, c.json.basketItems[0].price], ['150.50', '150.50', '150.50']],
    ['Thawani takes baisa', fx.thawaniFixture, { amount: 1250 }, (c) => c.json.products[0].unit_amount, 1250],
  ];
  for (const [name, fixture, extra, read, expected] of cases) {
    it(name, async () => assert.deepEqual(read((await create(fixture, extra)).call), expected));
  }
});

describe('authentication', () => {
  const header = async (fixture: ConformanceFixture) => (await create(fixture)).call.headers;
  it('uses each provider\'s own scheme', async () => {
    assert.equal((await header(fx.moyasarFixture))['authorization'], `Basic ${Buffer.from('sk_test_moyasar0123456789:').toString('base64')}`);
    assert.equal((await header(fx.tapFixture))['authorization'], 'Bearer sk_test_tap0123456789');
    assert.equal((await header(fx.paytabsFixture))['authorization'], 'SKEYpaytabs0123456789');
    assert.equal((await header(fx.paymobFixture))['authorization'], 'Token egy_sk_test_paymob0123456789');
    assert.equal((await header(fx.checkoutFixture))['authorization'], 'Bearer sk_sbox_abcdefghijklmnopqrstuvwxyza');
    assert.equal((await header(fx.thawaniFixture))['thawani-api-key'], 'thawani-secret-0123456789');
  });
  it('signs iyzico requests over the random key, the path and the exact body', async () => {
    const { call } = await create(fx.iyzicoFixture);
    const token = Object.fromEntries(Buffer.from(call.headers['authorization']!.replace('IYZWSv2 ', ''), 'base64').toString().split('&').map((part) => part.split(/:(.*)/s).slice(0, 2)));
    const path = new URL(call.url).pathname;
    assert.equal(token.apiKey, 'sandbox-api0123456789');
    assert.equal(token.signature, createHmac('sha256', 'sandbox-secret0123456789').update(token.randomKey + path + call.body).digest('hex'));
    assert.equal(call.headers['x-iyzi-rnd'], token.randomKey);
  });
  it('sends an older Checkout.com key without Bearer or a subdomain', async () => {
    const credentials = { secretKey: 'sk_test_0b9b5db6-f223-49d0-b68f-f6643dd4f808' };
    const { call } = await create({ ...fx.checkoutFixture, credentials });
    assert.equal(call.headers['authorization'], credentials.secretKey);
    assert.equal(call.url, 'https://api.sandbox.checkout.com/hosted-payments');
  });
});

describe('sandbox and production', () => {
  const hosts: [ConformanceFixture, string, string, Record<string, string>][] = [
    [fx.hyperpayFixture, 'eu-test.oppwa.com', 'eu-prod.oppwa.com', {}],
    [fx.checkoutFixture, 'vkuhvk4v.api.sandbox.checkout.com', 'vkuhvk4v.api.checkout.com', { secretKey: 'sk_abcdefghijklmnopqrstuvwxyza' }],
    [fx.iyzicoFixture, 'sandbox-api.iyzipay.com', 'api.iyzipay.com', { apiKey: 'live', secretKey: 'live' }],
    [fx.thawaniFixture, 'uatcheckout.thawani.om', 'checkout.thawani.om', {}],
    [fx.myfatoorahFixture, 'apitest.myfatoorah.com', 'api.myfatoorah.com', {}],
  ];
  for (const [fixture, sandbox, production, live] of hosts) {
    it(`${fixture.connector.name} has its own host for each`, async () => {
      assert.equal(new URL((await create(fixture)).call.url).host, sandbox);
      assert.equal(new URL((await create({ ...fixture, credentials: { ...fixture.credentials, ...live } }, {}, { environment: 'production' })).call.url).host, production);
    });
  }
  it('refuses a live key in the sandbox and a test key in production', async () => {
    const attempt = (fixture: ConformanceFixture, secretKey: string, environment: 'sandbox' | 'production') =>
      create({ ...fixture, credentials: { ...fixture.credentials, secretKey } }, {}, { environment });
    for (const fixture of [fx.moyasarFixture, fx.tapFixture]) {
      await assert.rejects(attempt(fixture, 'sk_live_1234567890', 'sandbox'), { code: 'configuration_error' });
      await assert.rejects(attempt(fixture, 'sk_test_1234567890', 'production'), { code: 'configuration_error' });
      await assert.rejects(attempt(fixture, 'pk_test_1234567890', 'sandbox'), { code: 'configuration_error', message: /secret key/ });
    }
  });
  it('sends test mode to HyperPay only in the sandbox', async () => {
    assert.equal((await create(fx.hyperpayFixture)).call.form['testMode'], 'EXTERNAL');
    assert.equal((await create(fx.hyperpayFixture, {}, { environment: 'production' })).call.form['testMode'], undefined);
  });
});

describe('Moyasar', () => {
  it('refunds through the payment behind the invoice and keeps partial refunds partial', async () => {
    const { fetch, payments } = setup(fx.moyasarFixture, [...fx.moyasarFixture.retrieved.succeeded, { json: { id: 'b6c0f8a2-1111-4222-8333-444455556666', status: 'refunded', amount: 15000, refunded: 5000, currency: 'SAR' } }]);
    const refund = await payments.refund({ paymentId: 'moyasar:inv_inv-1', amount: 5000 });
    assert.equal(fetch.calls[1]!.url, 'https://api.moyasar.com/v1/payments/b6c0f8a2-1111-4222-8333-444455556666/refund');
    assert.deepEqual(fetch.calls[1]!.json, { amount: 5000 });
    assert.equal(refund.status, 'succeeded');
  });
  it('reports the attempt that was paid, not an earlier one that was voided', async () => {
    const attempt = (id: string, status: string) => ({ id, status, amount: 15000, currency: 'SAR' });
    const { payments } = setup(fx.moyasarFixture, [{ json: { id: 'inv-1', status: 'paid', amount: 15000, currency: 'SAR', payments: [attempt('p1', 'voided'), attempt('p2', 'paid')] } }]);
    const payment = await payments.retrieve('moyasar:inv_inv-1');
    assert.deepEqual([payment.status, payment.transactionId], ['succeeded', 'moyasar:pay_p2']);
  });
  it('does not believe a refund that is missing from the payment', async () => {
    const { payments } = setup(fx.moyasarFixture, [...fx.moyasarFixture.retrieved.succeeded, { json: { id: 'x', status: 'paid', amount: 15000, refunded: 0, currency: 'SAR' } }]);
    await assert.rejects(payments.refund({ paymentId: 'moyasar:inv_inv-1' }), { code: 'ambiguous_outcome' });
  });
  it('believes Moyasar rather than the webhook body, which only carries a shared secret', async () => {
    const { payments } = setup(fx.moyasarFixture, [{ json: { id: 'inv-1', status: 'initiated', amount: 15000, currency: 'SAR', metadata: { reference: 'order-123' }, payments: [] } }]);
    const event = await payments.webhooks.verify(fx.moyasarFixture.webhook!.genuine(fx.moyasarFixture.credentials));
    assert.equal(event.type, 'payment.pending');
    assert.ok(!JSON.stringify(event.raw).includes('moyasar-webhook-secret'));
  });
  it('answers the one-time verification code of a new webhook', async () => {
    const { fetch, payments } = setup(fx.moyasarFixture, [{}]);
    const event = await payments.webhooks.verify({ headers: {}, body: JSON.stringify({ id: 'e', type: 'webhook_verification', secret_token: 'moyasar-webhook-secret', data: { webhook_id: 'w1', verification_code: '123456' } }) });
    assert.equal(event.type, 'other');
    assert.equal(fetch.calls[0]!.url, 'https://api.moyasar.com/v1/webhooks/w1/verify');
    assert.deepEqual(fetch.calls[0]!.json, { code: '123456' });
    assert.ok(!JSON.stringify(event.raw).includes('123456'));
  });
  it('voids and captures by payment id', async () => {
    const payment = (status: string) => ({ json: { id: 'p1', status, amount: 15000, captured: status === 'captured' ? 10000 : 0, currency: 'SAR' } });
    const a = setup(fx.moyasarFixture, [payment('authorized'), payment('captured')]);
    assert.equal((await a.payments.capture('moyasar:pay_p1', { amount: 10000 })).amount, 10000);
    const b = setup(fx.moyasarFixture, [payment('authorized'), payment('voided')]);
    assert.equal((await b.payments.void('moyasar:pay_p1')).status, 'voided');
    assert.equal(b.fetch.calls[1]!.method, 'POST');
  });
  it('charges a saved card once however often the same key is sent', async () => {
    const charge = { token: 'moyasar:token_1', amount: 5000, currency: 'SAR', reference: 'renewal-1', idempotencyKey: 'renewal-1/1' };
    const sent = await Promise.all([1, 2].map(async () => {
      const { fetch, payments } = setup(fx.moyasarFixture, [{ error: 'reset' }, { json: { id: 'p1', status: 'paid', amount: 5000, currency: 'SAR' } }]);
      assert.equal((await payments.chargeSavedCard(charge)).status, 'succeeded');
      return fetch.calls.map((call) => call.json.given_id);
    }));
    assert.equal(new Set(sent.flat()).size, 1);
    assert.match(sent[0]![0], /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('Tap', () => {
  it('maps methods to sources and repeats a lost request with the same idempotency key', async () => {
    const { fetch, payments } = setup(fx.tapFixture, [{ error: 'timeout' }, ...fx.tapFixture.created]);
    await payments.create({ ...fx.request, paymentMethod: 'mada', idempotencyKey: 'k1' });
    assert.equal(fetch.calls.length, 2);
    assert.deepEqual(fetch.calls.map((call) => call.json.reference.idempotent), ['k1', 'k1']);
    assert.equal(fetch.calls[0]!.json.source.id, 'src_sa.mada');
    assert.deepEqual(fetch.calls[0]!.json.customer.phone, { country_code: 966, number: 501234567 });
  });
  it('authorizes, captures as a new charge, and refunds that charge', async () => {
    const authorized = { json: { id: 'auth_1', object: 'authorize', status: 'AUTHORIZED', amount: 150, currency: 'SAR', reference: { order: 'order-123' }, customer: { id: 'cus_1' }, redirect: { url: 'https://shop.example/return' } } };
    const captured = { json: { id: 'chg_2', object: 'charge', status: 'CAPTURED', amount: 100, currency: 'SAR', reference: { order: 'order-123' } } };
    const { fetch, payments } = setup(fx.tapFixture, [authorized, captured]);
    const payment = await payments.capture('tap:auth_1', { amount: 10000 });
    assert.equal(payment.transactionId, 'tap:chg_2');
    assert.equal(fetch.calls[1]!.json.source.id, 'auth_1');
    assert.equal((await create(fx.tapFixture, { capture: false })).call.url, 'https://api.tap.company/v2/authorize');
  });
  it('voids an authorization', async () => {
    const { fetch, payments } = setup(fx.tapFixture, [{ json: { id: 'auth_1', status: 'AUTHORIZED', amount: 150, currency: 'SAR' } }, { json: { id: 'auth_1', status: 'VOID', amount: 150, currency: 'SAR' } }]);
    assert.equal((await payments.void('tap:auth_1')).status, 'voided');
    assert.equal(fetch.calls[1]!.url, 'https://api.tap.company/v2/authorize/auth_1/void');
  });
  it('keeps a card and charges it later without the customer', async () => {
    const paid = { json: { id: 'chg_1', object: 'charge', status: 'CAPTURED', amount: 150, currency: 'SAR', customer_initiated: true, customer: { id: 'cus_1' }, payment_agreement: { id: 'pa_1', contract: { id: 'card_1' } }, card: { brand: 'visa', last_four: '1111' } } };
    const { payments } = setup(fx.tapFixture, [paid]);
    const { savedCard } = await payments.retrieve('tap:chg_1');
    assert.deepEqual(savedCard, { token: 'tap:cus_1~card_1~pa_1', brand: 'VISA', last4: '1111' });
    const later = setup(fx.tapFixture, [{ json: { id: 'tok_1' } }, { json: { id: 'chg_2', object: 'charge', status: 'CAPTURED', amount: 50, currency: 'SAR', customer_initiated: false } }]);
    await later.payments.chargeSavedCard({ token: savedCard!.token, amount: 5000, currency: 'SAR', reference: 'renewal-1' });
    assert.deepEqual(later.fetch.calls[0]!.json, { saved_card: { card_id: 'card_1', customer_id: 'cus_1' } });
    assert.equal(later.fetch.calls[1]!.json.payment_agreement.id, 'pa_1');
    assert.equal(later.fetch.calls[1]!.json.customer_initiated, false);
  });
  it('reads a signed refund webhook', async () => {
    const refund = { id: 're_1', object: 'refund', charge_id: 'chg_1', status: 'REFUNDED', amount: 1.5, currency: 'KWD', created: '1767225600000', reference: { gateway: 'g', payment: 'p' } };
    const hashstring = createHmac('sha256', 'sk_test_tap0123456789').update('x_idre_1x_amount1.500x_currencyKWDx_gateway_referencegx_payment_referencepx_statusREFUNDEDx_created1767225600000').digest('hex');
    const event = await setup(fx.tapFixture, [{ json: refund }]).payments.webhooks.verify({ body: JSON.stringify({ ...refund, charge_id: 'chg_somebody_else' }), headers: { hashstring } });
    assert.equal(event.type, 'refund.succeeded');
    assert.deepEqual([event.refund?.id, event.refund?.paymentId, event.refund?.amount], ['tap:re_1', 'tap:chg_1', 1500]);
  });
});

describe('PayTabs', () => {
  it('sends follow-ups against the earlier transaction and refunds the capture', async () => {
    const auth = { json: { tran_ref: 'T1', tran_type: 'Auth', cart_id: 'order-123', cart_currency: 'SAR', cart_amount: '150.00', payment_result: { response_status: 'A' } } };
    const { fetch, payments } = setup(fx.paytabsFixture, [auth, { json: { ...auth.json, tran_ref: 'T2', tran_type: 'Capture' } }]);
    const payment = await payments.capture('paytabs:T1');
    assert.deepEqual([payment.status, payment.transactionId], ['succeeded', 'paytabs:T2']);
    assert.deepEqual([fetch.calls[1]!.json.tran_type, fetch.calls[1]!.json.tran_ref, fetch.calls[1]!.json.cart_amount], ['capture', 'T1', '150.00']);
    const voided = setup(fx.paytabsFixture, [auth, { json: { ...auth.json, tran_ref: 'T3', tran_type: 'Void' } }]);
    assert.equal((await voided.payments.void('paytabs:T1')).status, 'voided');
  });
  it('reports what was taken when a discount made it less than what was asked for', async () => {
    const body = { ...(fx.paytabsFixture.retrieved.succeeded[0]!.json as object), tran_total: '135.00' };
    const payment = await setup(fx.paytabsFixture, [{ json: body }]).payments.retrieve('paytabs:TST2600100001');
    assert.equal(payment.amount, 13500);
    assert.equal(isPaid(payment, fx.request), false);
  });
  it('reports a refused refund as declined', async () => {
    const { payments } = setup(fx.paytabsFixture, [...fx.paytabsFixture.retrieved.succeeded, { json: { tran_ref: 'T9', tran_type: 'Refund', payment_result: { response_status: 'D', response_message: 'Refund not allowed' } } }]);
    await assert.rejects(payments.refund({ paymentId: 'paytabs:TST2600100001' }), { code: 'declined', message: /Refund not allowed/ });
  });
  it('uses the host of the account\'s own region', async () => {
    assert.equal(new URL((await create({ ...fx.paytabsFixture, credentials: { ...fx.paytabsFixture.credentials, region: 'EG' } })).call.url).host, 'secure-egypt.paytabs.com');
    await assert.rejects(create({ ...fx.paytabsFixture, credentials: { ...fx.paytabsFixture.credentials, region: 'FR' } }), { code: 'configuration_error' });
  });
});

describe('HyperPay', () => {
  it('separates taken, pending, refused and uncertain result codes', () => {
    const cases: [string, string][] = [['000.000.000', 'succeeded'], ['000.100.110', 'succeeded'], ['000.400.101', 'failed'], ['000.400.000', 'succeeded'], ['000.200.000', 'requires_action'], ['800.400.500', 'processing'], ['800.100.151', 'failed'], ['100.396.101', 'failed'], ['900.100.300', 'unknown'], ['999.999.999', 'unknown'], ['000.400.030', 'unknown'], ['garbage', 'unknown']];
    for (const [code, status] of cases) assert.equal(oppwaStatus(code, 'DB'), status, code);
    assert.equal(oppwaStatus('000.100.110', 'PA'), 'authorized');
  });
  it('uses the mada entity for mada, in the id and in every later call', async () => {
    const { call, payment } = await create(fx.hyperpayFixture, { paymentMethod: 'mada' });
    assert.equal(call.form['entityId'], '8ac7a4c7000002');
    assert.equal(payment.id, 'hyperpay:mada.CHK1.uat01-vm-tx01');
    assert.deepEqual(payment.nextAction, { type: 'widget', scriptUrl: 'https://eu-test.oppwa.com/v1/paymentWidgets.js?checkoutId=CHK1.uat01-vm-tx01', integrity: 'sha384-abc', brands: 'MADA' });
    const { fetch, payments } = setup(fx.hyperpayFixture, fx.hyperpayFixture.retrieved.succeeded);
    const paid = await payments.retrieve(payment.id);
    assert.equal(fetch.calls[0]!.url, 'https://eu-test.oppwa.com/v1/checkouts/CHK1.uat01-vm-tx01/payment?entityId=8ac7a4c7000002');
    assert.equal(paid.transactionId, 'hyperpay:mada.pay_8ac7a4a19a00000001');
  });
  it('captures and voids with the platform\'s payment types', async () => {
    const auth = { json: { id: 'A1', paymentType: 'PA', amount: '150.00', currency: 'SAR', merchantTransactionId: 'order-123', result: { code: '000.100.110' } } };
    const capture = setup(fx.hyperpayFixture, [auth, { json: { ...auth.json, id: 'C1', paymentType: 'CP' } }]);
    assert.equal((await capture.payments.capture('hyperpay:default.pay_A1')).status, 'succeeded');
    assert.deepEqual([capture.fetch.calls[1]!.form['paymentType'], capture.fetch.calls[1]!.form['merchantTransactionId']], ['CP', 'order-123']);
    const reverse = setup(fx.hyperpayFixture, [auth, { json: { ...auth.json, id: 'V1', paymentType: 'RV' } }]);
    assert.equal((await reverse.payments.void('hyperpay:default.pay_A1')).status, 'voided');
    assert.equal(reverse.fetch.calls[1]!.form['amount'], undefined);
  });
  it('calls a refund ambiguous when the bank connection broke', async () => {
    const { payments } = setup(fx.hyperpayFixture, [...fx.hyperpayFixture.retrieved.succeeded, { json: { id: 'R1', result: { code: '900.100.300', description: 'timeout, uncertain result' } } }]);
    await assert.rejects(payments.refund({ paymentId: 'hyperpay:default.CHK1' }), { code: 'ambiguous_outcome', outcome: 'unknown' });
  });
  it('refuses a webhook with a shortened authentication tag', async () => {
    const { body, headers } = fx.hyperpayFixture.webhook!.genuine(fx.hyperpayFixture.credentials);
    const tag = (headers as Record<string, string>)['X-Authentication-Tag']!;
    await assert.rejects(setup(fx.hyperpayFixture, []).payments.webhooks.verify({ body, headers: { ...headers, 'X-Authentication-Tag': tag.slice(0, 8) } }), { code: 'invalid_webhook' });
  });
});

describe('MyFatoorah', () => {
  it('finds a paid payment by reference after losing the answer to create', async () => {
    const { fetch, payments } = setup(fx.myfatoorahFixture, [{ error: 'timeout' }, ...fx.myfatoorahFixture.retrieved.succeeded]);
    const payment = await payments.create(fx.myfatoorahFixture.request);
    assert.deepEqual([payment.id, payment.status], ['myfatoorah:915102', 'succeeded']);
    assert.deepEqual(fetch.calls[1]!.json, { Key: 'order-123', KeyType: 'CustomerReference' });
  });
  it('does not return an unpaid payment without its payment page', async () => {
    const { payments } = setup(fx.myfatoorahFixture, [{ error: 'timeout' }, ...fx.myfatoorahFixture.retrieved.requires_action!]);
    await assert.rejects(payments.create(fx.myfatoorahFixture.request), { code: 'ambiguous_outcome' });
  });
  it('stays ambiguous when the lookup finds nothing', async () => {
    const { payments } = setup(fx.myfatoorahFixture, [{ error: 'timeout' }, { json: { IsSuccess: false, Message: 'No data match the provided value' } }]);
    await assert.rejects(payments.create(fx.myfatoorahFixture.request), { code: 'ambiguous_outcome' });
  });
  it('refuses currencies it would report and refund in another one', async () => {
    await assert.rejects(create(fx.myfatoorahFixture, { currency: 'SAR' }), { code: 'unsupported_operation', message: /KWD/ });
    const { call } = await create({ ...fx.myfatoorahFixture, credentials: { ...fx.myfatoorahFixture.credentials, country: 'SA' } }, { currency: 'SAR' }, { environment: 'production' });
    assert.equal(call.url, 'https://api-sa.myfatoorah.com/v3/payments');
  });
  it('reports a refund as pending until it is confirmed', async () => {
    const { payments } = setup(fx.myfatoorahFixture, [...fx.myfatoorahFixture.retrieved.succeeded, ...fx.myfatoorahFixture.refunded!, { json: { IsSuccess: true, Data: { RefundStatusResult: [{ RefundId: 22202, RefundStatus: 'Refunded', RefundAmount: 5 }] } } }]);
    const refund = await payments.refund({ paymentId: 'myfatoorah:915102', amount: 5000 });
    assert.equal(refund.status, 'pending');
    const later = await payments.retrieveRefund(refund);
    assert.deepEqual([later.status, later.amount, later.id], ['succeeded', 5000, refund.id]);
  });
});

describe('Paymob', () => {
  it('signs the fields in the order of Paymob\'s published worked example', () => {
    const transaction = { amount_cents: 100, created_at: '2020-03-25T18:39:44.719228', currency: 'EGP', error_occured: false, has_parent_transaction: false, id: 2556706, integration_id: 6741, is_3d_secure: true, is_auth: false, is_capture: false, is_refunded: false, is_standalone_payment: true, is_voided: false, order: { id: 4778239 }, owner: 4705, pending: false, source_data: { pan: '2346', sub_type: 'MasterCard', type: 'card' }, success: true };
    assert.equal(paymobSignedText(transaction), '1002020-03-25T18:39:44.719228EGPfalsefalse25567066741truefalsefalsefalsetruefalse47782394705false2346MasterCardcardtrue');
  });
  it('signs each field in its own place', () => {
    // The worked example has many equal values, which would hide two fields that changed places.
    const names = ['amount_cents', 'created_at', 'currency', 'error_occured', 'has_parent_transaction', 'id', 'integration_id', 'is_3d_secure', 'is_auth', 'is_capture', 'is_refunded', 'is_standalone_payment', 'is_voided', 'order.id', 'owner', 'pending', 'source_data.pan', 'source_data.sub_type', 'source_data.type', 'success'];
    const transaction: Record<string, any> = { order: {}, source_data: {} };
    for (const name of names) { const [a, b] = name.split('.') as [string, string?]; if (b) transaction[a][b] = `<${name}>`; else transaction[a] = `<${name}>`; }
    assert.equal(paymobSignedText(transaction), names.map((name) => `<${name}>`).join(''));
  });
  it('sends numeric integration ids as numbers and names as text', async () => {
    const { call, payment } = await create(fx.paymobFixture);
    assert.deepEqual(call.json.payment_methods, [4569876, 'card']);
    assert.equal(call.json.billing_data.country, 'EGY');
    assert.equal((payment.nextAction as { url: string }).url, 'https://accept.paymob.com/unifiedcheckout/?publicKey=egy_pk_test_1&clientSecret=egy_csk_test_1');
  });
  it('says which credential a lookup needs', async () => {
    const { payments } = setup({ ...fx.paymobFixture, credentials: { ...fx.paymobFixture.credentials, legacyApiKey: undefined } }, []);
    await assert.rejects(payments.retrieve('paymob:ref_order-123'), { code: 'configuration_error', message: /legacyApiKey/ });
  });
  it('captures, voids and refunds by transaction id', async () => {
    const auth = { json: { id: 7, success: true, pending: false, is_auth: true, amount_cents: 15000, currency: 'EGP', order: { merchant_order_id: 'order-123' } } };
    const capture = setup(fx.paymobFixture, [auth, { json: { id: 8, success: true } }]);
    assert.equal((await capture.payments.capture('paymob:txn_7', { amount: 9000 })).transactionId, 'paymob:txn_8');
    assert.deepEqual(capture.fetch.calls[1]!.json, { transaction_id: '7', amount_cents: 9000 });
    const cancel = setup(fx.paymobFixture, [auth, { json: { id: 9, success: true } }]);
    assert.equal((await cancel.payments.void('paymob:txn_7')).status, 'voided');
    const refused = setup(fx.paymobFixture, [auth, { json: { id: 9, success: false, data: { message: 'Not allowed' } } }]);
    await assert.rejects(refused.payments.void('paymob:txn_7'), { code: 'declined' });
    const silent = setup(fx.paymobFixture, [auth, { json: { id: 9 } }]);
    await assert.rejects(silent.payments.void('paymob:txn_7'), { code: 'ambiguous_outcome' });
  });
});

describe('Checkout.com', () => {
  it('refuses three-decimal amounts that do not end in 0, before sending them', async () => {
    await assert.rejects(create(fx.checkoutFixture, { currency: 'KWD', amount: 1001 }), { code: 'unsupported_operation', message: /last digit is 0/ });
    assert.equal((await create(fx.checkoutFixture, { currency: 'KWD', amount: 1010 })).call.json.amount, 1010);
  });
  it('sends the idempotency key with a refund and reads its result from the actions', async () => {
    const { fetch, payments } = setup(fx.checkoutFixture, [...fx.checkoutFixture.retrieved.succeeded, { error: 'reset' }, ...fx.checkoutFixture.refunded!, { json: [{ id: 'act_refund1', type: 'Refund', approved: true, amount: 15000 }] }]);
    const refund = await payments.refund({ paymentId: 'checkout:hpp_xGQBg0AXl3cM', idempotencyKey: 'r1' });
    assert.deepEqual([fetch.calls[2]!.headers['cko-idempotency-key'], fetch.calls[3]!.headers['cko-idempotency-key']], ['r1', 'r1']);
    assert.equal(refund.status, 'pending');
    assert.equal((await payments.retrieveRefund(refund)).status, 'succeeded');
  });
  it('reports a capture as processing until its webhook', async () => {
    const { payments } = setup(fx.checkoutFixture, [...fx.checkoutFixture.retrieved.authorized!, { status: 202, json: { action_id: 'act_1' } }]);
    assert.equal((await payments.capture('checkout:hpp_xGQBg0AXl3cM')).status, 'processing');
  });
});

describe('iyzico', () => {
  it('refuses an answer whose signature does not match', async () => {
    const [reply] = fx.iyzicoFixture.retrieved.succeeded;
    const { payments } = setup(fx.iyzicoFixture, [{ json: { ...(reply!.json as object), price: 1 } }]);
    await assert.rejects(payments.retrieve('iyzico:cf_tok-1'), { code: 'provider_error', message: /signature/ });
  });
  it('reads a refusal that arrives as HTTP 200', async () => {
    const { payments } = setup(fx.iyzicoFixture, [{ json: { status: 'failure', errorCode: '5007', errorMessage: 'basketItems must be sent' } }]);
    await assert.rejects(payments.create(fx.iyzicoFixture.request), { code: 'invalid_request', providerCode: '5007' });
  });
  it('captures, voids and names what is missing', async () => {
    const authorized = fx.iyzicoFixture.retrieved.authorized!;
    const capture = setup(fx.iyzicoFixture, [...authorized, { json: { status: 'success' } }]);
    assert.equal((await capture.payments.capture('iyzico:cf_tok-1')).status, 'succeeded');
    await assert.rejects(setup(fx.iyzicoFixture, authorized).payments.capture('iyzico:cf_tok-1', { amount: 100 }), { code: 'unsupported_operation' });
    const cancel = setup(fx.iyzicoFixture, [...authorized, { json: { status: 'success' } }]);
    assert.equal((await cancel.payments.void('iyzico:cf_tok-1')).status, 'voided');
    await assert.rejects(create(fx.iyzicoFixture, { providerOptions: {} }), { code: 'invalid_request', missing: ['providerOptions.iyzico.identityNumber'] });
  });
});

describe('Thawani', () => {
  it('finds a session by reference after losing the answer to create, but not one for another amount', async () => {
    const lost = (total_amount: number) => setup(fx.thawaniFixture, [{ error: 'timeout' }, { json: { success: true, data: { session_id: 'checkout_abc', client_reference_id: 'order-123', payment_status: 'unpaid', total_amount, currency: 'OMR' } } }]).payments.create(fx.thawaniFixture.request);
    assert.deepEqual((await lost(15000)).nextAction, { type: 'redirect', url: 'https://uatcheckout.thawani.om/pay/checkout_abc?key=thawani-pub' });
    await assert.rejects(lost(14000), { code: 'ambiguous_outcome' });
  });
  it('refuses partial refunds, which Thawani can turn into full ones', async () => {
    const { payments } = setup(fx.thawaniFixture, fx.thawaniFixture.retrieved.succeeded);
    await assert.rejects(payments.refund({ paymentId: 'thawani:checkout_abc', amount: 100 }), { code: 'unsupported_operation' });
  });
  it('refunds the successful attempt, not a failed one', async () => {
    const { fetch, payments } = setup(fx.thawaniFixture, [...fx.thawaniFixture.retrieved.succeeded, ...fx.thawaniFixture.refunded!]);
    await payments.refund({ paymentId: 'thawani:checkout_abc' });
    assert.equal(fetch.calls[2]!.json.payment_id, 'p-1');
  });
  it('refuses a genuine webhook replayed after more than a day', async () => {
    const input = fx.thawaniFixture.webhook!.genuine(fx.thawaniFixture.credentials);
    const at = (days: number) => setup(fx.thawaniFixture, [], { now: () => Date.now() + days * 86_400_000 }).payments.webhooks.verify(input);
    assert.equal((await at(0.5)).type, 'payment.succeeded');
    await assert.rejects(at(1.1), { code: 'invalid_webhook', message: /too old/ });
  });
});

describe('Amazon Payment Services', () => {
  it('signs empty values and leaves out missing ones', () => {
    const sha = (text: string) => createHash('sha256').update(text).digest('hex');
    assert.equal(apsSignature({ b: '', a: null, d: undefined, c: 5, signature: 'x' }, 'p'), sha('pb=c=5p'));
  });
  it('signs a form for the browser and never sends the phrase', async () => {
    const { fetch, payments } = setup(fx.apsFixture, []);
    const payment = await payments.create({ ...fx.request, paymentMethod: 'mada' });
    assert.equal(fetch.calls.length, 0);
    const action = payment.nextAction as { fields: Record<string, string>; url: string };
    assert.equal(action.url, 'https://sbcheckout.payfort.com/FortAPI/paymentPage');
    assert.equal(action.fields['payment_option'], 'MADA');
    assert.match(action.fields['merchant_reference']!, /^order-123-[0-9a-f]{8}$/);
    assert.ok(!JSON.stringify(action).includes('aps-request-phrase'));
  });
  it('keeps the currency in the id, because a status check does not report it', async () => {
    const { payments } = setup(fx.apsFixture, fx.apsFixture.retrieved.succeeded);
    const payment = await payments.retrieve('aps:KWD.order-123-1a2b3c4d');
    assert.deepEqual([payment.currency, payment.reference], ['KWD', 'order-123']);
  });
});
