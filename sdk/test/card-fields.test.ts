// Paying with a card that was typed in the provider's own fields. Only their token comes here.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Payments, type CreatePaymentRequest, type PaymentsOptions } from '../src/index.ts';
import { declineReason } from '../src/util.ts';

const order: CreatePaymentRequest = { amount: 15000, currency: 'SAR', reference: 'A-1', returnUrl: 'https://shop.example/return', customer: { firstName: 'Noura', phone: '+966501234567' }, billing: { country: 'SA' } };
const CREDENTIALS = {
  tap: { secretKey: 'sk_test_x', publicKey: 'pk_test_x' }, checkout: { secretKey: 'sk_sbox_x', subdomain: 'abcd', publicKey: 'pk_sbox_x', processingChannelId: 'pc_1' }, moyasar: { secretKey: 'sk_test_x', publishableKey: 'pk_test_x' },
};
function setUp(provider: keyof typeof CREDENTIALS, answer: unknown, credentials: Record<string, string> = CREDENTIALS[provider]) {
  const sent: { url: string; body: any; headers: Headers }[] = [];
  const options: PaymentsOptions = { provider, credentials, maxRetries: 0, fetch: async (url, init) => { sent.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined, headers: new Headers(init?.headers) }); return Response.json(answer, { status: 201 }); } };
  return { payments: new Payments(options), sent };
}
const refuses = async (work: Promise<unknown>, pattern: RegExp) => assert.rejects(work, (error: Error) => pattern.test(error.message));

describe('the provider\'s card fields', () => {
  it('are described with what the browser needs, and with nothing secret', async () => {
    for (const [provider, wanted] of [['tap', { how: 'token', settings: { publicKey: 'pk_test_x' } }], ['checkout', { how: 'token', settings: { publicKey: 'pk_sbox_x', baseURLPrefix: 'abcd', environment: 'sandbox', processingChannelId: 'pc_1' }, wallets: ['apple_pay'] }], ['moyasar', { how: 'widget', settings: { publishableKey: 'pk_test_x' }, wallets: ['apple_pay'] }]] as const) {
      const { cardFields } = await setUp(provider, {}).payments.describe(provider);
      assert.deepEqual(cardFields, wanted); assert.doesNotMatch(JSON.stringify(cardFields), /sk_/);
    }
  });
  it('are not there without a public key, and a key of the wrong kind is refused', async () => {
    assert.equal((await setUp('tap', {}, { secretKey: 'sk_test_x' }).payments.describe('tap')).cardFields, undefined);
    for (const [provider, field] of [['tap', 'publicKey'], ['checkout', 'publicKey'], ['moyasar', 'publishableKey']] as const) for (const wrong of ['sk_test_x', 'pk_live_x', 'pk_prod']) {
      if (provider === 'checkout' && wrong === 'sk_test_x') continue;
      await refuses(setUp(provider, {}, { ...CREDENTIALS[provider], [field]: wrong }).payments.describe(provider), new RegExp(`${field} must be`));
    }
  });
  it('Tap: the token is the source of the charge, and 3-D Secure stays on', async () => {
    const { payments, sent } = setUp('tap', { id: 'chg_1', status: 'INITIATED', amount: 150, currency: 'SAR', transaction: { url: 'https://acs.example/1' }, reference: {} });
    const payment = await payments.create({ ...order, provider: 'tap', cardToken: 'tok_abcd1234' });
    assert.deepEqual([sent[0]!.body.source, sent[0]!.body.threeDSecure, payment.nextAction], [{ id: 'tok_abcd1234' }, true, { type: 'redirect', url: 'https://acs.example/1' }]);
  });
  it('Checkout.com: a payment of its own, with 3-D Secure, and with the key that a repeat is known by', async () => {
    const { payments, sent } = setUp('checkout', { id: 'pay_1', status: 'Pending', amount: 15000, currency: 'SAR', reference: 'A-1', _links: { redirect: { href: 'https://3ds.example/1' } } });
    const payment = await payments.create({ ...order, provider: 'checkout', cardToken: 'tok_abcd1234', idempotencyKey: 'k1' });
    const { url, body, headers } = sent[0]!;
    assert.deepEqual([new URL(url).pathname, body.source.type, body.source.token, body['3ds'], headers.get('cko-idempotency-key')], ['/payments', 'token', 'tok_abcd1234', { enabled: true }, 'k1']);
    assert.deepEqual([payment.id, payment.status, payment.nextAction], ['checkout:pay_1', 'requires_action', { type: 'redirect', url: 'https://3ds.example/1' }]);
  });
  it('Checkout.com: an answer without 3-D Secure is final at once', async () => {
    const { payments } = setUp('checkout', { id: 'pay_1', status: 'Declined', amount: 15000, currency: 'SAR', response_code: '20051', response_summary: 'Insufficient Funds' });
    const payment = await payments.create({ ...order, provider: 'checkout', cardToken: 'tok_abcd1234' });
    assert.deepEqual([payment.status, payment.failure?.reason], ['failed', 'insufficient_funds']);
  });
  it('Moyasar: their form pays the invoice that was made here, for the amount that was written here', async () => {
    const { payments, sent } = setUp('moyasar', { id: 'f3b1c1c0-0000-4000-8000-000000000001', status: 'initiated', amount: 15000, currency: 'SAR', url: 'https://checkout.moyasar.com/1', metadata: { reference: 'A-1' }, payments: [] });
    const here = await payments.create({ ...order, cardForm: 'here' }); const page = await payments.create(order);
    assert.equal(new URL(sent[0]!.url).pathname, '/v1/invoices'); assert.equal(page.nextAction?.type, 'redirect');
    assert.ok(here.nextAction?.type === 'widget' && here.nextAction.form === 'moyasar' && here.nextAction.integrity?.startsWith('sha384-') && /@\d+\.\d+\.\d+\//.test(here.nextAction.scriptUrl), 'one exact file');
    assert.deepEqual([here.nextAction.settings!['invoiceId'], here.nextAction.settings!['amount']], ['f3b1c1c0-0000-4000-8000-000000000001', '15000']); assert.doesNotMatch(JSON.stringify(here), /sk_test/);
    const wallet = await payments.create({ ...order, cardForm: 'here', paymentMethod: 'apple_pay' }); assert.ok(wallet.nextAction?.type === 'widget' && wallet.nextAction.settings!['methods'] === 'applepay');
  });
  it('a token goes to its own provider or nowhere, and a card number is no token', async () => {
    const { payments, sent } = setUp('tap', {});
    await refuses(payments.create({ ...order, cardToken: 'tok_abcd1234' }), /belongs to one provider/);
    for (const wrong of ['4111111111111111', 'tok', 'tok_1 2', 'x'.repeat(201), '<script>aaaaaa', 7]) await refuses(payments.create({ ...order, provider: 'tap', cardToken: wrong as string }), /must be the token|raw card data/);
    await refuses(setUp('moyasar', {}).payments.create({ ...order, provider: 'moyasar', cardToken: 'tok_abcd1234' }), /no card fields/);
    await refuses(setUp('tap', {}, { secretKey: 'sk_test_x' }).payments.create({ ...order, provider: 'tap', cardToken: 'tok_abcd1234' }), /no card fields/);
    assert.equal(sent.length, 0);
  });
});

describe('why a card was refused', () => {
  it('is one of a few reasons, whoever says it', () => {
    for (const [code, message, reason] of [
      ['20051', 'Insufficient Funds', 'insufficient_funds'], [undefined, 'INSUFFICIENT_FUNDS', 'insufficient_funds'], ['800.100.155', 'transaction declined (amount exceeds credit)', 'insufficient_funds'], ['51', 'DECLINED', 'insufficient_funds'],
      ['20054', 'Expired Card', 'expired_card'], [undefined, 'EXPIRED_CARD', 'expired_card'], ['20087', 'Bad Track Data', 'wrong_details'], ['800.100.153', 'transaction declined (invalid CVV)', 'wrong_details'], [undefined, 'Invalid card number', 'wrong_details'],
      ['20061', 'Exceeds Withdrawal Limit', 'limit'], ['800.100.162', 'transaction declined (limit exceeded)', 'limit'], ['57', 'Transaction not permitted', 'not_allowed'], [undefined, '3-D Secure transaction attempt failed (AUTHENTICATION_FAILED)', 'authentication'],
      [undefined, '3DSecure: cardholder not enrolled', 'authentication'], ['20154', '3DS authentication required', 'authentication'], ['05', 'Do not honour', 'refused'], [undefined, 'DECLINED', 'refused'], ['30041', 'Lost Card - Pick Up', 'refused'], ['43', 'Stolen card', 'refused'],
    ] as const) assert.equal(declineReason(code, message), reason, `${code} ${message}`);
  });
});
