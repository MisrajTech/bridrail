import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { Payments, isPaid } from '../src/client.ts';
import { builtInProviders } from '../src/registry.ts';
import { fakeFetch, startSimulator, type Simulator } from '../src/testing/index.ts';
import { webhookRoute } from '../src/web.ts';
import alrajhi, { answer } from './fixtures/alrajhi.ts';
import geidea, { order } from './fixtures/geidea.ts';
import paylink, { invoice } from './fixtures/paylink.ts';

const request = { amount: 15000, currency: 'SAR', reference: 'order-123', returnUrl: 'https://shop.example/return', customer: { firstName: 'Noura', phone: '+966501234567', email: 'n@example.com' } };

describe('routing knows where a national method can be paid', () => {
  const payments = new Payments({ provider: 'tap', credentials: { secretKey: 'sk_test_x' } });
  it('offers KNET for dinars and mada for riyals, and not the other way round', async () => {
    assert.deepEqual((await payments.route({ ...request, currency: 'KWD', paymentMethod: 'knet' })).candidates, ['tap']);
    const { candidates, excluded } = await payments.route({ ...request, paymentMethod: 'knet' });
    assert.deepEqual([candidates, excluded], [[], [{ provider: 'tap', reason: 'knet takes only KWD' }]]);
    assert.equal((await payments.route({ ...request, currency: 'KWD', paymentMethod: 'mada' })).excluded[0]!.reason, 'mada takes only SAR');
  });
});

describe('webhook addresses', () => {
  it('name the provider that was chosen, after a failover too', async () => {
    const calls: string[] = [];
    const fetcher = (async (url: string, init: RequestInit) => {
      calls.push(String(init.body));
      if (String(url).includes('tap.company')) throw Object.assign(new TypeError('no'), { cause: { code: 'ECONNREFUSED' } });
      return new Response(JSON.stringify({ tran_ref: 'T1', cart_currency: 'SAR', cart_amount: '150.00', cart_id: 'order-123', redirect_url: 'https://secure.clickpay.com.sa/p' }));
    }) as typeof fetch;
    const payments = new Payments({ providers: { tap: { credentials: { secretKey: 'sk_test_x' } }, clickpay: { credentials: { serverKey: 'S', profileId: '1' } } }, fetch: fetcher, sleep: async () => {}, defaults: { webhookUrl: 'https://shop.example/webhooks/{provider}' } });
    assert.equal((await payments.create(request)).provider, 'clickpay');
    assert.ok(calls[0]!.includes('https://shop.example/webhooks/tap'));
    assert.ok(calls.at(-1)!.includes('https://shop.example/webhooks/clickpay'));
  });
  it('are answered in the words the bank waits for', async () => {
    const payments = new Payments({ provider: 'alrajhi', credentials: alrajhi.credentials, fetch: fakeFetch(answer('CAPTURED')) });
    const { body, url } = alrajhi.webhook!.genuine(alrajhi.credentials);
    const response = await webhookRoute(payments, () => {})(new Request(url!, { method: 'POST', body: body as string }));
    assert.deepEqual([response.status, await response.json()], [200, [{ status: '1' }]]);
  });
});

describe('a simulation', () => {
  it('does not report an outage that nobody can foresee', async () => {
    const payments = new Payments({ provider: 'mock' });
    for (const amount of [15091, 15092]) assert.equal((await payments.simulate({ ...request, amount })).accepted, true);
  });
});

describe('ClickPay', () => {
  it('is the PayTabs connector on ClickPay\'s host, without a region', async () => {
    const fetcher = fakeFetch({ json: { tran_ref: 'T1', cart_currency: 'SAR', cart_amount: '150.00', cart_id: 'order-123', redirect_url: 'https://secure.clickpay.com.sa/p' } });
    await new Payments({ provider: 'clickpay', credentials: { serverKey: 'SKEY', profileId: '70303' }, fetch: fetcher }).create({ ...request, paymentMethod: 'mada' });
    const [call] = fetcher.calls;
    assert.equal(call!.url, 'https://secure.clickpay.com.sa/payment/request');
    assert.deepEqual([call!.headers['authorization'], call!.json.profile_id, call!.json.payment_methods], ['SKEY', '70303', ['mada']]);
  });
});

describe('Geidea', () => {
  const client = (...replies: Parameters<typeof fakeFetch>) => { const fetcher = fakeFetch(...replies); return { fetcher, payments: new Payments({ provider: 'geidea', credentials: geidea.credentials, fetch: fetcher, sleep: async () => {}, now: () => Date.UTC(2026, 11, 23, 13, 5, 9) }) }; };
  it('signs the public key, amount, currency, reference and time, and sends the customer to the right page', async () => {
    const { fetcher, payments } = client(...geidea.created);
    const payment = await payments.create({ ...geidea.request, amount: 15050 });
    const { json, url, headers } = fetcher.calls[0]!;
    assert.equal(url, 'https://api.ksamerchant.geidea.net/payment-intent/api/v2/direct/session');
    assert.equal(json.timestamp, '12/23/2026 1:05:09 PM');
    assert.equal(json.signature, createHmac('sha256', geidea.credentials['apiPassword']!).update(`${geidea.credentials['publicKey']}150.50SAR${json.merchantReferenceId}${json.timestamp}`).digest('base64'));
    assert.match(json.merchantReferenceId, /^order-123-[0-9a-f]{8}$/);
    assert.match(headers['authorization']!, /^Basic /);
    assert.equal((payment.nextAction as { url: string }).url, 'https://www.ksamerchant.geidea.net/hpp/checkout/?5e1f0c2a-session');
  });
  it('writes midnight and noon as Geidea does', async () => {
    for (const [hour, text] of [[0, '12:00:00 AM'], [12, '12:00:00 PM']] as const) {
      const fetcher = fakeFetch(...geidea.created);
      await new Payments({ provider: 'geidea', credentials: geidea.credentials, fetch: fetcher, now: () => Date.UTC(2026, 11, 23, hour) }).create(geidea.request);
      assert.equal(fetcher.calls[0]!.json.timestamp, `12/23/2026 ${text}`);
    }
  });
  it('refunds by the order, with a signature in the refund\'s own order of fields', async () => {
    const { fetcher, payments } = client({ json: order('Success', 'Paid') }, { json: { responseCode: '000' } });
    await payments.refund({ paymentId: 'geidea:order-123-1a2b3c4d', amount: 5000 });
    const { json, url } = fetcher.calls.at(-1)!;
    assert.ok(url.endsWith('/pgw/api/v2/direct/refund'));
    assert.equal(json.refundAmount, 50);
    assert.equal(json.signature, createHmac('sha256', geidea.credentials['apiPassword']!).update(`${json.timestamp}${geidea.credentials['publicKey']}50.00${json.orderId}`).digest('base64'));
  });
  it('takes a refusal inside a 200 as a refusal, and an empty 200 as no answer', async () => {
    await assert.rejects(client({ json: { responseCode: '100', detailedResponseCode: '019', detailedResponseMessage: 'Invalid signature' } }).payments.create(geidea.request), (error: any) => error.code === 'invalid_request' && error.providerCode === '100.019');
    await assert.rejects(client({ json: {} }).payments.create(geidea.request), { code: 'ambiguous_outcome' });
  });
  it('takes only the currency of the account', async () => {
    assert.match((await client(...geidea.created).payments.route({ ...geidea.request, currency: 'EGP' })).excluded[0]!.reason, /takes SAR in SA/);
  });
});

describe('Paylink', () => {
  const token = { json: { id_token: 't' } };
  const client = (...replies: Parameters<typeof fakeFetch>) => { const fetcher = fakeFetch(...replies); return { fetcher, payments: new Payments({ provider: 'paylink', credentials: paylink.credentials, fetch: fetcher, sleep: async () => {} }) }; };
  it('asks for a short-lived token, sends major units, and can limit the page to one method', async () => {
    const { fetcher, payments } = client(token, invoice('Pending'));
    await payments.create({ ...paylink.request, paymentMethod: 'stc_pay' });
    const [auth, add] = fetcher.calls;
    assert.deepEqual(auth!.json, { apiId: 'APP_ID_1', secretKey: 'paylink-secret-0123456789', persistToken: false });
    assert.equal(add!.headers['authorization'], 'Bearer t');
    assert.deepEqual([add!.json.amount, add!.json.supportedCardBrands, add!.json.products], [150, ['stcpay'], [{ title: 'order-123', price: 150, qty: 1 }]]);
  });
  it('does not try less than five riyals, or without a name and a number', async () => {
    const { payments } = client();
    assert.match((await payments.route({ ...paylink.request, amount: 499 })).excluded[0]!.reason, /5\.00 or more/);
    assert.match((await payments.route({ ...paylink.request, customer: {} })).excluded[0]!.reason, /customer\.firstName, customer\.phone/);
  });
  it('says that it cannot refund, instead of pretending', async () => {
    await assert.rejects(client(token, invoice('Paid')).payments.refund({ paymentId: 'paylink:1716194603030' }), { code: 'unsupported_operation' });
  });
  it('is not paid while a declined card leaves the invoice open', async () => {
    const payment = await client(token, invoice('Pending', { paymentErrors: [{ errorCode: '51', errorTitle: 'Insufficient funds' }] })).payments.retrieve('paylink:1716194603030');
    assert.deepEqual([payment.status, payment.failure?.providerCode], ['requires_action', '51']);
  });
});

describe('Al Rajhi Bank', () => {
  const client = (...replies: Parameters<typeof fakeFetch>) => { const fetcher = fakeFetch(...replies); return { fetcher, payments: new Payments({ provider: 'alrajhi', credentials: alrajhi.credentials, fetch: fetcher, sleep: async () => {} }) }; };
  it('sends the password only inside the encrypted part', async () => {
    const { fetcher, payments } = client(...alrajhi.created);
    const payment = await payments.create(alrajhi.request);
    const [call] = fetcher.calls;
    assert.equal(call!.url, 'https://securepayments.alrajhibank.com.sa/pg/payment/hosted.htm');
    assert.ok(!call!.body.includes(alrajhi.credentials['tranportalPassword']!));
    assert.match(call!.json[0].trandata, /^[0-9A-F]+$/);
    assert.equal((payment.nextAction as { url: string }).url, 'https://securepayments.alrajhibank.com.sa/pg/paymentpage.htm?PaymentID=600202600000000001');
  });
  it('refuses an answer about another payment, and one it cannot open', async () => {
    await assert.rejects(client(answer('CAPTURED', { trackId: 'someone-else' })).payments.retrieve('alrajhi:15000.order-123-1a2b3c4d'), /another payment/);
    await assert.rejects(client({ json: [{ status: '1', trandata: 'AABB' }] }).payments.retrieve('alrajhi:15000.order-123-1a2b3c4d'), { code: 'provider_error' });
    await assert.rejects(client(answer('CAPTURED'), { json: [{ status: '1', trandata: 'AABB' }] }).payments.refund({ paymentId: 'alrajhi:15000.order-123-1a2b3c4d' }), { code: 'ambiguous_outcome' });
  });
  it('does not take "SUCCESS" for money: it may only mean that the question was understood', async () => {
    const payment = await client(answer('SUCCESS')).payments.retrieve('alrajhi:15000.order-123-1a2b3c4d');
    assert.deepEqual([payment.status, isPaid(payment, { amount: 15000, currency: 'SAR' })], ['unknown', false]);
  });
  it('believes no notification without the token in its address', async () => {
    const { body } = alrajhi.webhook!.genuine(alrajhi.credentials);
    for (const url of ['https://shop.example/webhooks/alrajhi', 'https://shop.example/webhooks/alrajhi?token=wrong']) await assert.rejects(client(answer('CAPTURED')).payments.webhooks.verify({ body, headers: {}, url }), { code: 'invalid_webhook' });
  });
  it('needs a key of 32 characters', async () => {
    await assert.rejects(new Payments({ provider: 'alrajhi', credentials: { ...alrajhi.credentials, resourceKey: 'short' } }).route(alrajhi.request), /32 characters/);
  });
});

describe('the simulator', () => {
  let simulator: Simulator;
  before(async () => { simulator = await startSimulator(); });
  after(() => simulator.close());
  it('refuses what the real ones refuse: no key, a missing field, more back than was paid', async () => {
    assert.equal((await simulator.fetch('https://api.moyasar.com/v1/invoices', { method: 'POST', body: '{}' })).status, 401);
    const payments = new Payments({ provider: 'tap', credentials: { secretKey: 'sk_test_x' }, fetch: simulator.fetch });
    const payment = await payments.create(request);
    assert.equal((await payments.retrieve(payment.id)).status, 'requires_action');
    await fetch((payment.nextAction as { url: string }).url, { method: 'POST', body: new URLSearchParams({ do: 'paid' }), redirect: 'manual' });
    assert.equal((await payments.retrieve(payment.id)).status, 'succeeded');
    await payments.refund({ paymentId: payment.id, amount: 10000 });
    await assert.rejects(payments.refund({ paymentId: payment.id, amount: 10000 }), { code: 'invalid_request', message: /already returned/ });
    // A client that knows nothing of the first refund is refused by the provider.
    await assert.rejects(new Payments({ provider: 'tap', credentials: { secretKey: 'sk_test_x' }, fetch: simulator.fetch }).refund({ paymentId: payment.id, amount: 10000 }), /more than what is left/);
  });
  it('reaches nobody else', async () => {
    const answered = await simulator.fetch('https://example.com/anything', { method: 'POST' });
    assert.equal(answered.status, 404);
    assert.ok(builtInProviders.includes('geidea'));
  });
});
