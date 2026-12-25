import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { inspect } from 'node:util';
import {
  MemoryIdempotencyStore, PaymentError, Payments, fromDecimal, isPaid, toDecimal,
  type Connector, type CreatePaymentRequest, type PaymentsOptions, type TraceEvent,
} from '../src/index.ts';
import { fakeFetch, signMockWebhook } from '../src/testing/index.ts';
import { scrub, splitPhone } from '../src/util.ts';

const request: CreatePaymentRequest = { amount: 15000, currency: 'SAR', reference: 'order-1' };

/** A connector whose behaviour each test decides. */
function fake(id: string, overrides: Partial<Connector> = {}): Connector & { created: number } {
  const connector = {
    id, name: id, created: 0,
    credentials: [{ name: 'key', description: 'Key', primary: true }],
    capabilities: { checkout: 'redirect', countries: ['SA', 'KW'], currencies: ['SAR', 'KWD'], paymentMethods: ['card', 'mada'], authorize: true, partialCapture: true, partialRefund: true, webhook: { verification: 'signature', registration: 'dashboard' } },
    async create(r: CreatePaymentRequest) { connector.created++; return { id: `${id}-1`, status: 'requires_action' as const, amount: r.amount, currency: r.currency, raw: {} }; },
    retrieve: async () => ({ id: `${id}-1`, transactionId: `${id}-1`, status: 'succeeded' as const, amount: 15000, currency: 'SAR', raw: {} }),
    ...overrides,
  };
  return connector as unknown as Connector & { created: number };
}
const client = (connectors: Connector[], options: Partial<PaymentsOptions> = {}) =>
  new Payments({ providers: Object.fromEntries(connectors.map(({ id }) => [id, {}])), connectors, sleep: async () => {}, ...options });
const failing = (code: 'provider_unavailable' | 'ambiguous_outcome' | 'declined' | 'rate_limited') => async () => { throw new PaymentError(code, code); };

describe('money', () => {
  it('converts minor units to decimals and back, exactly, in each precision', () => {
    for (const [minor, currency, text] of [[15000, 'SAR', '150.00'], [1, 'SAR', '0.01'], [1250, 'KWD', '1.250'], [5, 'IQD', '0.005'], [100, 'JPY', '100'], [-50, 'AED', '-0.50']] as const) {
      assert.equal(toDecimal(minor, currency), text);
      assert.equal(fromDecimal(text, currency), minor);
    }
    for (const minor of [1010, 1115, 435, 110, 2901, 8_999_999_999_999]) assert.equal(fromDecimal(Number(toDecimal(minor, 'SAR')), 'SAR'), minor);
  });
  it('accepts trailing zeros but not lost precision, signs in the wrong place or text', () => {
    assert.equal(fromDecimal('150.0000', 'SAR'), 15000);
    for (const bad of ['1.234', '1,00', '', ' ', 'NaN', '1e3', null, {}, '--1', '99999999999999999']) assert.equal(fromDecimal(bad, 'SAR'), undefined, String(bad));
    assert.equal(fromDecimal('1.00', undefined), undefined);
  });
  it('refuses fractions of a minor unit and unknown currencies', () => {
    assert.throws(() => toDecimal(1.5, 'SAR'), { code: 'invalid_request' });
    assert.throws(() => toDecimal(1, 'XYZ'), { code: 'invalid_request' });
  });
});

describe('helpers', () => {
  it('splits phone numbers by the longest matching country code', () => {
    assert.deepEqual(splitPhone('+971501234567'), { countryCode: '971', number: '501234567' });
    assert.deepEqual(splitPhone('00965 5000 1234'), { countryCode: '965', number: '50001234' });
    assert.equal(splitPhone('0501234567'), undefined);
  });
  it('scrubs card numbers and secrets from messages', () => {
    assert.equal(scrub('card 4111 1111 1111 1111 with sk_test_abcdef', ['sk_test_abcdef']), 'card [redacted] with [redacted]');
    assert.equal(scrub('transaction 1234567890123456', []), 'transaction 1234567890123456');
  });
  it('calls a payment paid only when status, amount and currency all match', () => {
    const paid = { status: 'succeeded', amount: 15000, currency: 'SAR' } as const;
    assert.ok(isPaid(paid, request));
    assert.ok(!isPaid({ ...paid, amount: 1 }, request));
    assert.ok(!isPaid({ ...paid, currency: 'KWD' }, request));
    assert.ok(!isPaid({ status: 'succeeded' }, request));
    assert.ok(!isPaid({ ...paid, status: 'authorized' }, request));
  });
});

describe('configuration', () => {
  it('names what is wrong', () => {
    assert.throws(() => new Payments({}), { code: 'configuration_error' });
    assert.throws(() => new Payments({ provider: undefined }), { code: 'configuration_error' });
    assert.throws(() => new Payments({ provider: 'nope' }), { code: 'configuration_error', message: /moyasar/ });
    assert.throws(() => new Payments({ provider: 'mock', providers: { mock: {} } }), { code: 'configuration_error' });
    assert.throws(() => new Payments({ provider: 'mock', environment: 'live' as never }), { code: 'configuration_error' });
  });
  it('lists missing credentials with the variables that would supply them, and rejects misspelt ones', async () => {
    await assert.rejects(new Payments({ provider: 'moyasar' }).describe('moyasar'), { code: 'configuration_error', message: /MOYASAR_SECRET_KEY/ });
    await assert.rejects(new Payments({ provider: 'moyasar', credentials: { secretkey: 'x' } }).describe('moyasar'), { message: /has no credential "secretkey"/ });
  });
  it('reads credentials from the environment, and the generic key only for a single provider', async (t) => {
    const set = (name: string, value: string) => { process.env[name] = value; t.after(() => delete process.env[name]); };
    set('PAYMENT_API_KEY', 'sk_test_generic');
    const fetch = fakeFetch({ json: { id: 'i', status: 'initiated', amount: 15000, currency: 'SAR', url: 'https://x.example' } });
    await new Payments({ provider: 'moyasar', fetch }).create(request);
    assert.equal(fetch.calls[0]!.headers['authorization'], `Basic ${Buffer.from('sk_test_generic:').toString('base64')}`);
    const several = new Payments({ providers: { moyasar: {}, tap: {} } });
    await assert.rejects(several.describe('tap'), { code: 'configuration_error', message: /TAP_SECRET_KEY/ });
    set('TAP_SECRET_KEY', 'sk_test_tap');
    assert.equal((await several.describe('tap')).id, 'tap');
  });
  it('does not confuse the generic apiKey with iyzico\'s own', async () => {
    await assert.rejects(new Payments({ provider: 'iyzico', credentials: { apiKey: 'public-half' } }).describe('iyzico'), { message: /secretKey/ });
  });
  it('never prints credentials', () => {
    const payments = new Payments({ provider: 'moyasar', credentials: { secretKey: 'sk_test_hidden' } });
    for (const text of [inspect(payments, { depth: 9, showHidden: true }), JSON.stringify(payments), String(payments)]) assert.ok(!text.includes('sk_test_hidden'));
  });
  it('refuses the mock provider in production', async () => {
    await assert.rejects(new Payments({ provider: 'mock', environment: 'production' }).create(request), { code: 'configuration_error' });
  });
});

describe('request validation', () => {
  const payments = new Payments({ provider: 'mock' });
  const cases: [string, Partial<CreatePaymentRequest>][] = [
    ['a fraction', { amount: 150.5 }], ['zero', { amount: 0 }], ['a negative amount', { amount: -1 }], ['text', { amount: '100' as never }], ['an unsafe integer', { amount: 2 ** 60 }],
    ['a lower-case currency', { currency: 'sar' }], ['an unknown currency', { currency: 'XYZ' }], ['an empty reference', { reference: ' ' }], ['a long reference', { reference: 'x'.repeat(101) }],
    ['a relative URL', { returnUrl: '/return' }], ['a script URL', { returnUrl: 'javascript:alert(1)' }],
  ];
  for (const [name, change] of cases) it(`refuses ${name}`, () => assert.rejects(payments.create({ ...request, ...change }), { code: 'invalid_request' }));
  it('refuses raw card data anywhere in the request', async () => {
    for (const extra of [{ card: { number: '4111', cvv: '123' } }, { providerOptions: { tap: { card_number: '4111111111111111' } } }, { cardNumber: '4111111111111111' }, { card: { number: '4111 1111 1111 1111' } }, { card: { number: 4111111111111111 } }]) {
      await assert.rejects(payments.create({ ...request, ...extra } as CreatePaymentRequest), { code: 'invalid_request', message: /raw card data/ });
    }
  });
});

describe('routing', () => {
  const a = fake('a'), b = fake('b'), c = fake('c');
  const candidates = async (options: Partial<PaymentsOptions>, change: Partial<CreatePaymentRequest> = {}) => (await client([a, b, c], options).route({ ...request, ...change })).candidates;

  it('keeps the configured order by default and obeys an explicit provider', async () => {
    assert.deepEqual(await candidates({}), ['a', 'b', 'c']);
    assert.deepEqual(await candidates({}, { provider: 'c' }), ['c']);
    await assert.rejects(candidates({}, { provider: 'z' }), { code: 'configuration_error' });
  });
  it('takes the first rule that applies', async () => {
    const routing = { rules: [{ when: { currency: 'KWD' }, providers: ['c'] }, { when: { paymentMethod: ['mada'], maxAmount: 20000 }, providers: ['b', 'a'] }] };
    assert.deepEqual(await candidates({ routing }, { currency: 'KWD' }), ['c']);
    assert.deepEqual(await candidates({ routing }, { paymentMethod: 'mada' }), ['b', 'a']);
    assert.deepEqual(await candidates({ routing }, { paymentMethod: 'mada', amount: 20001 }), ['a', 'b', 'c']);
  });
  it('rules out providers with a reason, and explains when none is left', async () => {
    const needy = fake('needy', { requires: ['customer.email|customer.phone', 'returnUrl'] });
    const payments = client([needy, a]);
    const plan = await payments.route(request);
    assert.deepEqual(plan.excluded, [{ provider: 'needy', reason: 'needs customer.email or customer.phone, returnUrl' }]);
    await assert.rejects(payments.create({ ...request, currency: 'EUR' }), { code: 'no_route', message: /needy does not take EUR; a does not take EUR/ });
    await assert.rejects(payments.create({ ...request, provider: 'needy' }), { code: 'invalid_request', missing: ['customer.email|customer.phone', 'returnUrl'] });
    await assert.rejects(payments.create({ ...request, country: 'TR' }), { code: 'no_route' });
  });
  it('spreads weighted traffic by reference, the same way every time', async () => {
    const payments = client([a, b], { routing: { strategy: 'weighted', weights: { a: 80, b: 20 } } });
    const count = { a: 0, b: 0 };
    for (let i = 0; i < 2000; i++) {
      const [chosen] = (await payments.route({ ...request, reference: `order-${i}` })).candidates as ['a' | 'b'];
      count[chosen]++;
      if (i < 50) assert.equal((await payments.route({ ...request, reference: `order-${i}` })).candidates[0], chosen);
    }
    assert.ok(Math.abs(count.a / 2000 - 0.8) < 0.04, JSON.stringify(count));
    assert.deepEqual(await candidates({ routing: { strategy: 'weighted', weights: { a: 0, b: 1, c: 0 } } }), ['b', 'a', 'c']);
  });
  it('orders by fee for the amount, with unpriced providers last', async () => {
    const routing = { strategy: 'cost', fees: { b: { percent: 1, fixed: 100 }, c: { percent: 2.5 } } } as const;
    assert.deepEqual(await candidates({ routing }, { amount: 1000 }), ['c', 'b', 'a']);
    assert.deepEqual(await candidates({ routing }, { amount: 100000 }), ['b', 'c', 'a']);
  });
  it('orders by measured latency', async () => {
    let now = 0;
    const slow = fake('slow', { retrieve: async () => { now += 900; return { id: '1', status: 'succeeded', raw: {} }; } });
    const quick = fake('quick', { retrieve: async () => { now += 90; return { id: '1', status: 'succeeded', raw: {} }; } });
    const payments = client([slow, quick], { routing: { strategy: 'latency' }, now: () => now });
    await payments.retrieve('slow:1');
    await payments.retrieve('quick:1');
    assert.deepEqual((await payments.route(request)).candidates, ['quick', 'slow']);
  });
});

describe('failover and retries', () => {
  it('moves on only when the provider did not process the request', async () => {
    const good = fake('good');
    assert.equal((await client([fake('bad', { create: failing('provider_unavailable') }), good]).create(request)).provider, 'good');
    for (const code of ['ambiguous_outcome', 'declined'] as const) {
      const spare = fake('spare');
      await assert.rejects(client([fake('bad', { create: failing(code) }), spare]).create(request), { code });
      assert.equal(spare.created, 0, code);
    }
  });
  it('never moves on after an error it does not recognise', async () => {
    const spare = fake('spare');
    await assert.rejects(client([fake('bad', { create: async () => { throw new TypeError('bug'); } }), spare]).create(request), TypeError);
    assert.equal(spare.created, 0);
  });
  it('can be told not to fail over, and lists every attempt when all fail', async () => {
    const down = () => fake('x', { create: failing('provider_unavailable') });
    await assert.rejects(client([{ ...down(), id: 'x' }, fake('y')], { routing: { failover: false } }).create(request), { code: 'provider_unavailable' });
    await assert.rejects(client([{ ...down(), id: 'x' }, { ...down(), id: 'y' }]).create(request), (error: PaymentError) => {
      assert.deepEqual(error.attempts?.map((attempt) => attempt.provider), ['x', 'y']);
      return error.code === 'provider_unavailable';
    });
  });
  it('waits as long as a rate limit asks, up to a limit', async () => {
    const waits: number[] = [];
    const sleep = async (ms: number) => { waits.push(ms); };
    const limited = (seconds: string) => new Payments({ provider: 'moyasar', credentials: { apiKey: 'sk_test_1' }, sleep, fetch: fakeFetch({ status: 429, headers: { 'retry-after': seconds } }) });
    await assert.rejects(limited('2').create(request), { code: 'rate_limited' });
    assert.deepEqual(waits, [2000, 2000]);
    await assert.rejects(limited('60').create(request), { code: 'rate_limited' });
    assert.equal(waits.length, 2);
  });
  it('does not follow a redirect with the credentials', async () => {
    const payments = new Payments({ provider: 'moyasar', credentials: { apiKey: 'sk_test_1' }, sleep: async () => {}, fetch: fakeFetch({ status: 302, headers: { location: 'https://evil.example' } }) });
    await assert.rejects(payments.create(request), { code: 'ambiguous_outcome' });
  });
});

describe('circuit breaker', () => {
  it('pauses a failing provider, tests it once after the cooldown, and brings it back', async () => {
    let now = 0;
    let down = true;
    const flaky = fake('flaky', { create: async (r) => { if (down) throw new PaymentError('provider_unavailable', 'down'); return { id: '1', status: 'requires_action', amount: r.amount, currency: r.currency, raw: {} }; } });
    const payments = client([flaky, fake('spare')], { health: { failureThreshold: 3, cooldownMs: 1000 }, now: () => now, maxRetries: 0 });
    for (let i = 0; i < 3; i++) assert.equal((await payments.create({ ...request, reference: `r${i}` })).provider, 'spare');
    const plan = await payments.route(request);
    assert.deepEqual(plan.candidates, ['spare']);
    assert.match(plan.excluded[0]!.reason, /circuit breaker/);
    assert.equal((await payments.describe('flaky')).health.state, 'open');
    now = 1000;
    assert.deepEqual((await payments.route(request)).candidates, ['flaky', 'spare']);
    await payments.create(request);
    assert.deepEqual((await payments.route(request)).candidates, ['spare'], 'one failed test pauses it again');
    now = 2000;
    down = false;
    assert.equal((await payments.create(request)).provider, 'flaky');
    assert.equal((await payments.describe('flaky')).health.state, 'closed');
  });
  it('does not count declines', async () => {
    const payments = client([fake('strict', { create: failing('declined') })], { health: { failureThreshold: 1 } });
    await assert.rejects(payments.create(request), { code: 'declined' });
    assert.equal((await payments.describe('strict')).health.state, 'closed');
  });
});

describe('idempotency', () => {
  it('returns the first result for the same key, even to simultaneous requests', async () => {
    const provider = fake('p');
    const payments = client([provider]);
    const first = await payments.create({ ...request, idempotencyKey: 'k' });
    assert.deepEqual(await payments.create({ ...request, idempotencyKey: 'k' }), first);
    assert.equal(provider.created, 1);
    const together = await Promise.allSettled([1, 2, 3].map(() => payments.create({ ...request, idempotencyKey: 'k2' })));
    assert.equal(together.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal(provider.created, 2);
  });
  it('refuses the same key for a different request', async () => {
    const payments = client([fake('p')]);
    await payments.create({ ...request, idempotencyKey: 'k' });
    await assert.rejects(payments.create({ ...request, amount: 1, idempotencyKey: 'k' }), { code: 'idempotency_conflict' });
  });
  it('frees the key after a safe failure and holds it after an ambiguous one', async () => {
    let mode: 'declined' | 'ambiguous_outcome' | undefined = 'declined';
    let calls = 0;
    const payments = client([fake('p', { create: async (r) => { calls++; if (mode) throw new PaymentError(mode, mode); return { id: '1', status: 'requires_action', amount: r.amount, currency: r.currency, raw: {} }; } })]);
    const attempt = () => payments.create({ ...request, idempotencyKey: 'k' });
    await assert.rejects(attempt(), { code: 'declined' });
    mode = 'ambiguous_outcome';
    await assert.rejects(attempt(), { code: 'ambiguous_outcome' });
    mode = undefined;
    await assert.rejects(attempt(), { code: 'ambiguous_outcome' });
    assert.equal(calls, 2);
  });
  it('works across processes that share a store, whose records survive JSON', async () => {
    const shared = new Map<string, string>();
    const store = () => ({
      claim: async (key: string, record: object) => { const old = shared.get(key); if (old) return JSON.parse(old); shared.set(key, JSON.stringify(record)); return undefined; },
      put: async (key: string, record: object) => void shared.set(key, JSON.stringify(record)),
      delete: async (key: string) => void shared.delete(key),
    });
    const provider = fake('p');
    const first = await client([provider], { store: store() }).create({ ...request, idempotencyKey: 'k' });
    assert.deepEqual(await client([provider], { store: store() }).create({ ...request, idempotencyKey: 'k' }), first);
    assert.equal(provider.created, 1);
  });
  it('expires records and never drops one that guards an unsettled payment', async () => {
    let now = 0;
    const store = new MemoryIdempotencyStore({ maxEntries: 2, now: () => now });
    await store.claim('a', { state: 'ambiguous', fingerprint: '' }, 100);
    await store.claim('b', { state: 'completed', fingerprint: '' }, 100);
    await store.claim('c', { state: 'ambiguous', fingerprint: '' }, 100);
    assert.equal(await store.claim('b', { state: 'ambiguous', fingerprint: '' }, 100).catch((e) => e.code), 'configuration_error');
    assert.equal((await store.claim('a', { state: 'in_progress', fingerprint: '' }, 100))?.state, 'ambiguous');
    now = 101;
    assert.equal(await store.claim('a', { state: 'in_progress', fingerprint: '' }, 100), undefined);
  });
});

describe('changing a payment', () => {
  const authorized = { retrieve: async () => ({ id: 'p-1', status: 'authorized' as const, amount: 15000, currency: 'SAR', raw: {} }) };
  it('checks state and amount before the provider is asked to act', async () => {
    let acted = 0;
    const act = async () => { acted++; return { id: 'x', status: 'succeeded' as const, raw: {} }; };
    const paid = client([fake('p', { refund: act, capture: act })]);
    await assert.rejects(paid.capture('p:p-1'), { code: 'invalid_request', message: /succeeded/ });
    await assert.rejects(paid.refund({ paymentId: 'p:p-1', currency: 'KWD' }), { code: 'invalid_request' });
    await assert.rejects(paid.refund({ paymentId: 'p:p-1', amount: 0 }), { code: 'invalid_request' });
    const held = client([fake('p', { ...authorized, refund: act, capture: act })]);
    await assert.rejects(held.refund({ paymentId: 'p:p-1' }), { message: /void it instead/ });
    await assert.rejects(held.capture('p:p-1', { amount: 15001 }), { code: 'invalid_request' });
    const unclear = client([fake('p', { retrieve: async () => ({ id: 'p-1', status: 'unknown', raw: {} }), refund: act })]);
    await assert.rejects(unclear.refund({ paymentId: 'p:p-1' }), { code: 'provider_error' });
    assert.equal(acted, 0);
  });
  it('refunds what is left when no amount is given', async () => {
    let refunded = 0;
    const payments = client([fake('p', {
      retrieve: async () => ({ id: 'p-1', status: 'partially_refunded', amount: 15000, amountRefunded: 4000, currency: 'SAR', raw: {} }),
      refund: async ({ amount }) => { refunded = amount; return { id: 'r', status: 'succeeded', amount, raw: {} }; },
    })]);
    await payments.refund({ paymentId: 'p:p-1' });
    assert.equal(refunded, 11000);
    await assert.rejects(payments.refund({ paymentId: 'p:p-1', amount: 11001 }), { code: 'invalid_request' });
  });
  it('says plainly what a provider cannot do', async () => {
    const payments = client([fake('p')]);
    await assert.rejects(payments.refund({ paymentId: 'p:p-1' }), { code: 'unsupported_operation', operation: 'refund' });
    await assert.rejects(payments.findByReference({ provider: 'p', reference: 'x' }), { code: 'unsupported_operation' });
    await assert.rejects(payments.retrieve('no-prefix'), { code: 'invalid_request' });
    await assert.rejects(payments.retrieve('other:1'), { code: 'configuration_error' });
    await assert.rejects(payments.chargeSavedCard({ ...request, token: 'other:tok' }), { code: 'configuration_error' });
  });
});

describe('webhook handling', () => {
  const setup = async () => {
    const payments = new Payments({ provider: 'mock' });
    const payment = await payments.create(request);
    const body = JSON.stringify({ id: 'evt-1', paymentId: payment.id });
    return { payments, input: { body, headers: signMockWebhook(body) } };
  };
  it('runs the handler once per event and reports a repeat', async () => {
    const { payments, input } = await setup();
    let handled = 0;
    assert.equal((await payments.webhooks.handle(input, () => handled++)).duplicate, false);
    assert.equal((await payments.webhooks.handle(input, () => handled++)).duplicate, true);
    assert.equal(handled, 1);
  });
  it('lets the next delivery through when the handler failed', async () => {
    const { payments, input } = await setup();
    await assert.rejects(payments.webhooks.handle(input, () => { throw new Error('database down'); }), /database down/);
    let handled = 0;
    await payments.webhooks.handle(input, () => handled++);
    assert.equal(handled, 1);
  });
  it('lets a later delivery through when the process died in the handler', async () => {
    let now = Date.now();
    const store = new MemoryIdempotencyStore({ now: () => now });
    const make = () => new Payments({ provider: 'mock', store, now: () => now });
    const { input } = await setup();
    void make().webhooks.handle(input, () => new Promise(() => {}));
    await new Promise((resolve) => setTimeout(resolve, 5));
    await assert.rejects(make().webhooks.handle(input, () => {}), { code: 'idempotency_in_progress' });
    now += 5 * 60 * 1000 + 1;
    assert.equal((await make().webhooks.handle(input, () => {})).duplicate, false);
  });
  it('does not run two deliveries of one event at the same time', async () => {
    const { payments, input } = await setup();
    let release = () => {};
    const first = payments.webhooks.handle(input, () => new Promise<void>((resolve) => { release = resolve; }));
    await new Promise((resolve) => setTimeout(resolve, 5));
    await assert.rejects(payments.webhooks.handle(input, () => {}), { code: 'idempotency_in_progress' });
    release();
    await first;
  });
  it('accepts bytes and a Headers object, and asks which provider when there are several', async () => {
    const { payments, input } = await setup();
    assert.equal((await payments.webhooks.verify({ body: Buffer.from(input.body), headers: new Headers(input.headers) })).type, 'payment.succeeded');
    await assert.rejects(new Payments({ providers: { mock: {}, moyasar: {} } }).webhooks.verify(input), { code: 'invalid_request' });
  });
});

describe('the mock provider', () => {
  const payments = new Payments({ provider: 'mock', sleep: async () => {} });
  it('goes through authorize, capture, refund and void', async () => {
    const held = await payments.create({ ...request, capture: false });
    assert.equal((await payments.retrieve(held.id)).status, 'authorized');
    const captured = await payments.capture(held.id, { amount: 10000 });
    assert.deepEqual([captured.status, captured.amount], ['succeeded', 10000]);
    assert.equal((await payments.refund({ paymentId: captured.id })).amount, 10000);
    assert.equal((await payments.void(held.id)).status, 'voided');
  });
  it('fails on request', async () => {
    const outcome = async (amount: number) => (await payments.retrieve((await payments.create({ ...request, amount })).id)).status;
    assert.deepEqual([await outcome(15001), await outcome(15002), await outcome(15003)], ['failed', 'processing', 'expired']);
    await assert.rejects(payments.create({ ...request, amount: 15091 }), { code: 'provider_unavailable' });
    await assert.rejects(payments.create({ ...request, amount: 15092 }), { code: 'ambiguous_outcome' });
  });
});

describe('tracing', () => {
  it('reports each attempt without customer data, and survives a broken listener', async () => {
    const events: TraceEvent[] = [];
    const payments = new Payments({
      provider: 'moyasar', credentials: { apiKey: 'sk_test_1' }, sleep: async () => {}, onTrace: (event) => { events.push(event); throw new Error('logger down'); },
      fetch: fakeFetch({ error: 'refused' }, { json: { id: 'i', status: 'initiated', amount: 15000, currency: 'SAR', url: 'https://x.example' } }),
    });
    await payments.create({ ...request, customer: { email: 'noura@example.com' } });
    assert.deepEqual(events.map(({ operation, ok, attempt, errorCode }) => [operation, ok, attempt, errorCode]), [['create', false, 1, 'provider_unavailable'], ['create', true, 2, undefined]]);
    assert.ok(!JSON.stringify(events).includes('noura'));
  });
});
