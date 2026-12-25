import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Payments, isPaid, PaymentError, type CreatePaymentRequest } from '../src/index.ts';
import { runSandbox, startSimulator, testCards, World, type Outcome, type Simulator, type WorldOptions } from '../src/testing/index.ts';
import { isCardNumber } from '../src/util.ts';

const HEX = '0f'.repeat(32);
const secret = (id: string) => (id === 'hyperpay' ? HEX : `secret-of-${id}`);
const credentials: Record<string, Record<string, string>> = {
  moyasar: { secretKey: 'sk_test_x', webhookSecret: secret('moyasar') }, tap: { secretKey: 'sk_test_x' }, paytabs: { serverKey: 'server-key', profileId: '1', region: 'SA' }, clickpay: { serverKey: 'server-key', profileId: '1' },
  paylink: { apiId: 'APP_ID_1', secretKey: 'secret-key', webhookSecret: secret('paylink') }, tabby: { secretKey: 'sk_test_x', merchantCode: 'm', region: 'SA', webhookSecret: secret('tabby') }, hyperpay: { accessToken: 'access-token', entityId: 'e1', madaEntityId: 'e2', webhookSecret: HEX },
  checkout: { secretKey: 'sk_sbox_x', subdomain: 'shop', webhookSecret: secret('checkout') }, myfatoorah: { apiToken: 'api-token', country: 'KW', webhookSecret: secret('myfatoorah') }, paymob: { secretKey: 'secret-key', publicKey: 'public-key', integrationIds: '1', region: 'SA', webhookSecret: secret('paymob'), legacyApiKey: 'legacy-key' },
  thawani: { secretKey: 'secret-key', publishableKey: 'public-key', webhookSecret: secret('thawani') }, tamara: { apiToken: 'api-token', notificationToken: secret('tamara') },
};
const currencies: Record<string, string> = { myfatoorah: 'KWD', thawani: 'OMR' };
const ids = Object.keys(credentials);
const order = (provider: string, more: Partial<CreatePaymentRequest> = {}): CreatePaymentRequest => ({
  amount: 15000, currency: currencies[provider] ?? 'SAR', reference: `order-${provider}`, provider, returnUrl: 'https://shop.example/back', webhookUrl: `https://shop.example/hooks/${provider}`,
  customer: { firstName: 'Noura', lastName: 'Example', phone: '+966501234567', email: 'n@example.com', registeredAt: '2026-01-01' }, billing: { line1: 'Street 1', city: 'Riyadh', country: 'SA', postalCode: '12345' }, items: [{ name: 'Lamp', quantity: 1, unitAmount: 15000, category: 'Home' }], ...more,
});
const settled = () => new Promise((done) => { setTimeout(done, 30); });

/** A shop and the world in one process: webhooks go straight to `handle`. */
function shop(options: WorldOptions = {}) {
  const events: { type: string; id: string; duplicate: boolean }[] = [];
  const refused: string[] = [];
  let payments!: Payments;
  const world = new World({
    webhooks: Object.fromEntries(ids.map((id) => [id, { url: `https://shop.example/hooks/${id}`, secret: secret(id) }])),
    deliver: (async (url: string, init: RequestInit) => {
      const provider = new URL(url).pathname.split('/').at(-1)!;
      try {
        const { event, duplicate } = await payments.webhooks.handle({ provider, body: String(init.body), headers: init.headers as Record<string, string>, url }, () => {});
        events.push({ type: event.type, id: event.id, duplicate });
        return new Response('ok');
      } catch (error) { refused.push((error as PaymentError).code); return new Response('no', { status: 401 }); }
    }) as typeof fetch,
    ...options, settings: { slowMs: 10, ...options.settings },
  });
  payments = new Payments({ providers: Object.fromEntries(ids.map((id) => [id, { credentials: credentials[id]! }])), fetch: world.fetch, sleep: async () => {} });
  const visit = (outcome: Outcome) => {
    const sale = world.payments()[0]!;
    const reply = world.act(sale.id, { outcome })!;
    return outcome === 'challenge' ? world.act(sale.id, { bank: 'confirm', code: '123456' })! : reply;
  };
  return { world, payments, events, refused, visit };
}

describe('the practice world', () => {
  for (const id of ids) {
    it(`plays ${id} from the first call to the refund, webhooks included`, async () => {
      const { world, payments, events, refused, visit } = shop();
      const request = order(id);
      const created = await payments.create(request);
      assert.equal(created.status, 'requires_action');
      assert.ok(world.pageOf(created.nextAction as { url: string }), 'its payment page was not found');
      assert.equal((await payments.retrieve(created.id)).status, 'requires_action');
      const back = visit('approved');
      if (id !== 'hyperpay') assert.equal(back.to?.url, request.returnUrl);
      await settled();
      let payment = await payments.retrieve(created.id);
      if (payment.status === 'authorized') { await payments.capture(created.id); payment = await payments.retrieve(created.id); }
      assert.equal(payment.status, 'succeeded');
      assert.ok(isPaid(payment, request));
      const partial = id !== 'paylink' && id !== 'thawani';
      if (id !== 'paylink') {
        const refund = await payments.refund({ paymentId: created.id, amount: partial ? 5000 : 15000, idempotencyKey: 'r1' });
        await settled();
        const found = refund.status === 'pending' ? await payments.retrieveRefund(refund) : refund;
        assert.deepEqual([found.status, refund.amount], ['succeeded', partial ? 5000 : 15000]);
        assert.equal(world.payments()[0]!.refunded, partial ? 5000 : 15000);
      }
      await settled();
      assert.deepEqual(refused, []);
      assert.ok(events.some(({ type }) => type === (['tabby', 'tamara'].includes(id) ? 'payment.authorized' : 'payment.succeeded')), `heard ${JSON.stringify(events)}`);
      world.close();
    });
    it(`plays a refusal by ${id}`, async () => {
      const { world, payments, visit, refused } = shop();
      const created = await payments.create(order(id));
      visit('expired_card');
      await settled();
      const payment = await payments.retrieve(created.id);
      // These leave the invoice open for another card, so the refusal is not the payment's own state.
      if (!['paylink', 'thawani', 'checkout'].includes(id)) assert.equal(payment.status, 'failed');
      // Moyasar's answer carries the reason, but the connector reads only settled attempts of an invoice.
      if (['tap', 'paytabs', 'clickpay', 'hyperpay', 'paymob', 'paylink'].includes(id)) assert.equal(payment.failure?.reason, 'expired_card');
      assert.deepEqual(refused, []);
      world.close();
    });
  }

  it('gives every reason for a refusal through the connector', async () => {
    for (const outcome of ['insufficient_funds', 'refused', 'expired_card', 'wrong_details', 'limit', 'not_allowed', 'authentication'] as const) for (const id of ['tap', 'paytabs', 'hyperpay']) {
      const { world, payments, visit } = shop();
      const { id: paymentId } = await payments.create(order(id));
      visit(outcome);
      assert.equal((await payments.retrieve(paymentId)).failure?.reason, outcome, `${id} ${outcome}`);
      world.close();
    }
  });
  it('plays a slow bank, a lost way back, an expired page and a customer who leaves', async () => {
    const run = async (outcome: Outcome) => { const one = shop(); const { id } = await one.payments.create(order('tap')); const reply = one.visit(outcome); const first = (await one.payments.retrieve(id)).status; await settled(); const last = (await one.payments.retrieve(id)).status; one.world.close(); return [Boolean(reply.to), first, last, one.events.length]; };
    assert.deepEqual(await run('slow'), [true, 'processing', 'succeeded', 1]);
    assert.deepEqual(await run('lost'), [false, 'succeeded', 'succeeded', 1]);
    assert.deepEqual(await run('expired'), [false, 'expired', 'expired', 1]);
    assert.deepEqual(await run('abandoned'), [false, 'requires_action', 'requires_action', 0]);
  });
  it('asks for the bank\'s code, and takes no other', async () => {
    const { world, payments } = shop();
    await payments.create(order('paytabs'));
    const { id } = world.payments()[0]!;
    assert.match(world.act(id, { card: testCards.find(({ outcome }) => outcome === 'challenge')!.number })!.body, /123456/);
    assert.match(world.act(id, { bank: 'confirm', code: '000000' })!.body, /role="alert"/);
    assert.equal(world.payments()[0]!.state, 'open');
    world.act(id, { bank: 'confirm', code: '123456' });
    assert.equal(world.payments()[0]!.state, 'paid');
    world.close();
  });
  it('reads no real card number: its own cannot be one, and one that could is thrown away', async () => {
    for (const { number, outcome } of testCards) assert.equal(isCardNumber(number), false, outcome);
    assert.equal(new Set(testCards.map(({ number }) => number)).size, testCards.length);
    const { world, payments } = shop();
    await payments.create(order('tap'));
    const { id } = world.payments()[0]!;
    const page = world.act(id, { card: '4111 1111 1111 1111' })!;
    assert.match(page.body, /role="alert"/);
    assert.ok(!page.body.includes('4111') && !JSON.stringify([world.timeline, world.payments()]).includes('1111'));
    assert.equal(world.payments()[0]!.state, 'open');
    world.close();
  });
  it('speaks Arabic and English, and escapes what the shop wrote', async () => {
    const { world, payments } = shop();
    await payments.create(order('checkout', { reference: '<img src=x>', locale: 'ar' }));
    const { id } = world.payments()[0]!;
    assert.match(world.page(id)!.body, /dir="rtl"/);
    assert.match(world.page(id, { lang: 'en' })!.body, /dir="ltr"/);
    assert.ok(!world.page(id)!.body.includes('<img'));
    world.close();
  });

  it('delivers webhooks twice, late, forged or never', async () => {
    const twice = shop({ settings: { webhooks: { copies: 2, forge: true } } });
    await twice.payments.create(order('paytabs'));
    twice.visit('approved');
    await new Promise((done) => { setTimeout(done, 400); });
    assert.deepEqual(twice.refused, ['invalid_webhook']);
    assert.deepEqual(twice.events.map(({ duplicate }) => duplicate), [false, true]);
    assert.equal(twice.world.timeline.filter(({ kind, forged }) => kind === 'webhook' && forged).length, 1);
    twice.world.close();

    const mixed = shop({ settings: { webhooks: { shuffle: true } } });
    await mixed.payments.create(order('checkout'));
    mixed.visit('approved');
    await new Promise((done) => { setTimeout(done, 1000); });
    assert.deepEqual(mixed.events.map(({ type }) => type), ['payment.succeeded', 'payment.authorized']);
    mixed.world.close();

    const never = shop({ settings: { webhooks: { drop: true } } });
    await never.payments.create(order('tap'));
    never.visit('approved');
    await settled();
    assert.equal(never.events.length, 0);
    never.world.close();
  });
  it('sends a webhook again, and a forged copy that every connector refuses', async () => {
    for (const id of ids) {
      const { world, payments, events, refused, visit } = shop();
      await payments.create(order(id));
      visit('approved');
      await settled();
      const { delivery } = world.timeline.findLast(({ kind }) => kind === 'webhook')!;
      assert.equal(await world.replay(delivery!), true, id);
      assert.equal(events.at(-1)!.duplicate, true, id);
      assert.equal(await world.replay(delivery!, { forged: true }), false, id);
      assert.deepEqual(refused, ['invalid_webhook'], id);
      world.close();
    }
  });

  it('breaks the connection the way it is told, and the SDK draws the right conclusion', async () => {
    const attempt = async (kind: 'down' | 'gone' | 'lost' | 'busy' | 'garbled', provider: string, times = 9) => {
      const { world, payments } = shop();
      world.fail({ kind, provider, operation: 'create', times });
      const error = await payments.create(order(provider)).then(() => undefined, (e: PaymentError) => e);
      const { length } = world.payments();
      world.close();
      return [error?.code, error?.outcome, length];
    };
    assert.deepEqual(await attempt('down', 'moyasar'), ['provider_unavailable', 'not_processed', 0]);
    assert.deepEqual(await attempt('gone', 'moyasar'), ['ambiguous_outcome', 'unknown', 0]);
    assert.deepEqual(await attempt('lost', 'moyasar'), ['ambiguous_outcome', 'unknown', 1]);
    assert.deepEqual(await attempt('busy', 'moyasar'), ['rate_limited', 'not_processed', 0]);
    assert.deepEqual(await attempt('garbled', 'moyasar'), ['ambiguous_outcome', 'unknown', 1]);
    // Tap knows the key again: one charge, however often the answer is lost.
    assert.deepEqual(await attempt('lost', 'tap', 1), [undefined, undefined, 1]);
    // Thawani can be asked by reference, so the payment is found.
    assert.deepEqual(await attempt('lost', 'thawani'), [undefined, undefined, 1]);
    assert.throws(() => shop().world.fail({ kind: 'explode' as 'down' }), /There is no fault/);
  });
  it('holds, takes and lets go', async () => {
    for (const id of ['tap', 'paytabs', 'checkout', 'hyperpay']) {
      const { world, payments, visit } = shop();
      const created = await payments.create(order(id, { capture: false }));
      visit('approved');
      assert.equal((await payments.retrieve(created.id)).status, 'authorized', id);
      const captured = await payments.capture(created.id, { amount: 10000 });
      const now = await payments.retrieve(captured.id);
      assert.deepEqual([now.status, now.amount], ['succeeded', 10000], id);
      await payments.refund({ paymentId: captured.id, amount: 4000 });
      assert.equal(world.payments().length, 1);
      assert.deepEqual([world.payments()[0]!.captured, world.payments()[0]!.refunded], [10000, 4000], id);
      const held = await payments.create(order(id, { capture: false, reference: 'second' }));
      visit('approved');
      await payments.void(held.id);
      assert.equal((await payments.retrieve(held.id)).status, 'voided', id);
      world.close();
    }
  });
  it('charges a card the customer agreed to keep', async () => {
    for (const id of ['tap', 'paytabs']) {
      const { world, payments, visit } = shop();
      const created = await payments.create(order(id, { saveCard: true }));
      visit('approved');
      const { savedCard } = await payments.retrieve(created.id);
      const again = await payments.chargeSavedCard({ token: savedCard!.token, amount: 5000, currency: 'SAR', reference: 'month-2' });
      assert.equal(again.status, 'succeeded', id);
      world.close();
    }
  });
  it('writes a settlement report: paid, less refunds, less the fee you set', async () => {
    const { world, payments, visit } = shop({ settings: { fee: { percent: 2, fixed: 100 } } });
    const { id } = await payments.create(order('tap'));
    visit('approved');
    await payments.refund({ paymentId: id, amount: 5000 });
    await payments.create(order('tap', { reference: 'refused' }));
    visit('refused');
    const { lines, totals } = world.settlement({ provider: 'tap' });
    assert.deepEqual(lines.map(({ type, gross, fee, net }) => [type, gross, fee, net]), [['payment', 15000, 400, 14600], ['refund', -5000, 0, -5000]]);
    assert.deepEqual(totals, [{ provider: 'tap', currency: 'SAR', payments: 1, refunds: 1, gross: 15000, refunded: 5000, fee: 400, net: 9600 }]);
    assert.deepEqual(world.settlement({ provider: 'paytabs' }), { lines: [], totals: [] });
    world.close();
  });
  it('shows no key or webhook secret in its timeline', async () => {
    for (const id of ids) {
      const { world, payments, visit } = shop();
      await payments.create(order(id));
      visit('approved');
      await settled();
      const text = JSON.stringify(world.timeline);
      for (const value of [credentials[id]!['webhookSecret'], credentials[id]!['notificationToken'], ...(['tap', 'moyasar'].includes(id) ? [] : [credentials[id]!['secretKey'], credentials[id]!['serverKey'], credentials[id]!['apiToken'], credentials[id]!['accessToken']])]) assert.ok(!value || !text.includes(`"${value}`) && !text.includes(` ${value}`), `${id} shows ${value}`);
      world.close();
    }
  });
});

describe('the simulator\'s server', () => {
  let simulator: Simulator;
  before(async () => { simulator = await startSimulator(); });
  after(() => simulator.close());
  const ask = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => { const answer = await fetch(`${simulator.url}${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); return { status: answer.status, text: await answer.text() }; };

  it('is controlled over HTTP, and cuts real connections', async () => {
    const payments = new Payments({ provider: 'moyasar', credentials: credentials['moyasar']!, fetch: simulator.fetch, sleep: async () => {} });
    await ask('POST', '/control/faults', { kind: 'lost', operation: 'create' });
    await assert.rejects(payments.create(order('moyasar')), { code: 'ambiguous_outcome' });
    await ask('POST', '/control/faults', { kind: 'down', operation: 'create', times: 9 });
    await assert.rejects(payments.create(order('moyasar')), { code: 'provider_unavailable' });
    await ask('DELETE', '/control/faults');
    const [payment] = (JSON.parse((await ask('GET', '/control/payments')).text) as { payments: { id: string }[] }).payments;
    const acted = JSON.parse((await ask('POST', `/control/payments/${payment!.id}/act`, { outcome: 'approved' })).text) as { payment: { state: string } };
    assert.equal(acted.payment.state, 'paid');
    assert.match((await ask('GET', '/control/settlement?format=csv')).text, /^type,at,provider.*\npayment,/);
    assert.equal((await ask('POST', '/control/faults', { kind: 'explode' })).status, 400);
    assert.equal((await ask('POST', '/control/settings', { latencyMs: 5, webhooks: { copies: 2, nothing: 1 } })).status, 200);
    assert.deepEqual([simulator.world.settings.latencyMs, simulator.world.settings.webhooks.copies], [5, 2]);
    await ask('POST', '/control/reset', {});
    assert.equal(simulator.world.payments().length, 0);
  });
  it('lets no website use the control API', async () => {
    assert.equal((await ask('POST', '/control/reset', {}, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await ask('POST', '/control/reset', undefined, { 'content-type': 'text/plain' })).status, 415);
    assert.equal((await ask('POST', '/control/reset', {}, { origin: simulator.url })).status, 200);
  });
  it('shows a dashboard in both languages', async () => {
    assert.match((await ask('GET', '/?lang=ar')).text, /<html lang="ar" dir="rtl">/);
    assert.match((await ask('GET', '/?lang=en')).text, /Practice providers/);
  });
  it('starts from a command', async () => {
    let said = '';
    assert.equal(await runSandbox(['--help'], (text) => { said += text; }), undefined);
    assert.match(said, /--shop <url>/);
    const running = await runSandbox(['--port', '0', '--shop', 'http://localhost:3000', '--copies', '2'], (text) => { said += text; });
    assert.equal(running!.world.settings.webhooks.copies, 2);
    assert.match(said, /TAMARA_NOTIFICATION_TOKEN=/);
    await running!.close();
    await assert.rejects(runSandbox(['--port', 'x']), /whole number/);
  });
});
