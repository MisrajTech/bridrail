// A card typed in the shop's page, in the provider's fields: the token on its way through the engine and the route, and
// everything that can come of it. The provider here is a puppet.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PaymentError, Payments, type Connector, type ProviderPayment } from 'bridrail-fintech';
import { createCheckout, type CheckoutClient } from '../src/headless.ts';
import { checkoutRoute, type CheckoutOptions, type CheckoutOrder, type OrderChange } from '../src/server.ts';

const SHOP = 'https://shop.example';
type Verdict = 'ok' | 'bank' | 'held' | 'used' | { code?: string; message: string };
function shop({ verdict = 'ok' as Verdict, how = 'token' as 'token' | 'widget' | null, checkout = {} as Partial<CheckoutOptions>, order = {} as Partial<CheckoutOrder>, pause = 0 } = {}) {
  const sales = new Map<string, ProviderPayment>(); const asked: Record<string, unknown>[] = []; const captured: string[] = [];
  const say = { verdict };
  const connector = {
    id: 'acme', name: 'Acme', credentials: [{ name: 'secretKey', description: 'x', required: true }, { name: 'publicKey', description: 'x', secret: false }],
    capabilities: { countries: ['SA'], currencies: ['SAR'], paymentMethods: ['card', 'mada', 'visa', 'apple_pay'], checkout: 'redirect', authorize: true, partialRefund: true, webhook: { verification: 'signature', registration: 'dashboard' } },
    cardFields: ({ publicKey }: Record<string, string>) => (how ? { how, settings: { publicKey: publicKey! }, wallets: ['apple_pay'] } : undefined),
    async create(request: Record<string, any>) {
      asked.push(request); if (pause) await new Promise((done) => { setTimeout(done, pause); });
      const now = say.verdict;
      if (now === 'used') throw new PaymentError('invalid_request', 'token was already used');
      const id = `s${sales.size + 1}`; const status = !request['cardToken'] || now === 'bank' ? 'requires_action' : now === 'ok' ? 'succeeded' : now === 'held' ? 'authorized' : 'failed';
      const made: ProviderPayment = { id, status, amount: request['amount'], currency: request['currency'], reference: request['reference'], raw: {}, ...(status === 'requires_action' ? { nextAction: { type: 'redirect' as const, url: `https://bank.example/${id}` } } : {}), ...(typeof now === 'object' && status === 'failed' ? { failure: { code: 'declined' as const, message: now.message, ...(now.code ? { providerCode: now.code } : {}) } } : {}) };
      sales.set(id, made); return { ...made };
    },
    retrieve: async (id: string) => { const { nextAction: _, ...plain } = sales.get(id)!; return plain; },
    capture: async ({ id }: { id: string }) => { captured.push(id); const now = { ...sales.get(id)!, status: 'succeeded' as const }; sales.set(id, now); return now; },
  } as unknown as Connector;
  let row: CheckoutOrder = { amount: 24900, currency: 'SAR', country: 'SA', ...order }; const saved: OrderChange[] = [];
  const route = checkoutRoute(new Payments({ providers: { acme: { credentials: { secretKey: 'sk_very_secret', publicKey: 'pk_1' } } }, connectors: [connector], maxRetries: 0 }), {
    url: `${SHOP}/api/checkout`, resultUrl: (id) => `${SHOP}/${id}`, card: 'here', order: () => structuredClone(row), save: (_id, change) => { saved.push(structuredClone(change)); row = { ...row, attempts: change.attempts, status: change.status }; }, ...checkout,
  });
  const ask = async (path: string, body?: object) => { const answer = await route(new Request(`${SHOP}/api/checkout/${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})); return { status: answer.status, body: await answer.json() as Record<string, any> }; };
  const left: unknown[] = [];
  const browser = (): CheckoutClient => createCheckout({ order: '1', endpoint: `${SHOP}/api/checkout`, waits: [0, 0, 0, 0], leave: (next) => { left.push(next); }, platform: { leave: () => {}, can: () => true }, fetch: ((url: string, init: RequestInit) => route(new Request(url, init))) as typeof fetch });
  return { ask, say, sales, asked, captured, saved, left, browser, row: () => row, pay: (token?: string, form = 'acme', method = 'card') => ask('pay', { order: '1', method, ...(token ? { token, form } : {}) }) };
}
const TOKEN = 'tok_1234567890';

describe('the fields in the page', () => {
  it('are offered only when the shop asks for them and the provider has them, with public settings only', async () => {
    const { body } = await shop().ask('session?order=1');
    assert.deepEqual(body['methods'], [{ id: 'apple_pay', includes: [], fields: { form: 'acme', settings: { publicKey: 'pk_1' } } }, { id: 'card', includes: ['mada', 'visa'], fields: { form: 'acme', settings: { publicKey: 'pk_1' } } }]);
    assert.doesNotMatch(JSON.stringify(body), /sk_/);
    for (const other of [shop({ checkout: { card: 'page' } }), shop({ how: null })]) assert.ok((await other.ask('session?order=1')).body['methods'].every((method: object) => !('fields' in method)));
  });
  it('a form that opens after the payment is made needs nothing before it, and the provider is told to open it here', async () => {
    const made = shop({ how: 'widget' }); assert.ok((await made.ask('session?order=1')).body['methods'].every((method: object) => !('fields' in method)));
    await made.pay(); assert.equal(made.asked[0]!['cardForm'], 'here');
  });
});

describe('paying with a token', () => {
  it('that is accepted at once pays the order, once, and leads nowhere else', async () => {
    const made = shop(); const { body } = await made.pay(TOKEN);
    assert.deepEqual([body, made.asked[0]!['cardToken'], made.row().status], [{ status: 'paid' }, TOKEN, 'paid']);
    assert.equal(made.saved.filter(({ status, before }) => status === 'paid' && before !== 'paid').length, 1);
    assert.deepEqual((await made.pay('tok_another_one')).body, { status: 'paid' }); assert.equal(made.asked.length, 1);
  });
  it('that needs the bank sends the customer there', async () => {
    const { body } = await shop({ verdict: 'bank' }).pay(TOKEN); assert.deepEqual([body['status'], body['next']], ['open', { type: 'redirect', url: 'https://bank.example/s1' }]);
  });
  it('that only reserves the money has it taken', async () => {
    const made = shop({ verdict: 'held' }); assert.deepEqual([(await made.pay(TOKEN)).body, made.captured], [{ status: 'paid' }, ['s1']]);
  });
  it('that is refused says why in one word, and never in the bank\'s own', async () => {
    for (const [message, reason] of [['Insufficient funds', 'insufficient_funds'], ['Expired card', 'expired_card'], ['Invalid CVV', 'wrong_details'], ['Exceeds limit', 'limit'], ['Not permitted to cardholder', 'not_allowed'], ['3DS authentication failed', 'authentication'], ['Stolen card, call the police', 'refused']] as const) {
      const made = shop({ verdict: { message } }); const { body } = await made.pay(TOKEN);
      assert.deepEqual(body, { status: 'failed', declined: reason }); assert.equal((await made.ask('status?order=1')).body['declined'], reason);
      // And the next card may work.
      made.say.verdict = 'ok'; assert.deepEqual((await made.pay('tok_second_card')).body, { status: 'paid' });
    }
  });
  it('that was used before, or is too old, is asked for again, and nothing stays behind', async () => {
    const made = shop({ verdict: 'used' }); const { status, body } = await made.pay(TOKEN);
    assert.deepEqual([status, body, made.row().attempts], [422, { error: 'card' }, []]);
  });
  it('of other fields than the ones shown is not passed on, nor is anything that is no token', async () => {
    const made = shop(); assert.deepEqual((await made.pay(TOKEN, 'another')).body, { error: 'card' });
    assert.deepEqual((await made.ask('pay', { order: '1', method: 'card', token: { evil: 1 }, form: 'acme' })), { status: 409, body: { error: 'card' } });
    assert.deepEqual((await shop({ checkout: { card: 'page' } }).pay(TOKEN)).body, { error: 'card' });
    for (const wrong of ['4111111111111111', 'x', '<b>aaaaaaaa']) { const { body } = await made.pay(wrong); assert.ok(!('next' in body) && body['status'] !== 'paid', wrong); }
    assert.equal(made.asked.length, 0);
  });
  it('is one payment, however often it is sent at the same moment', async () => {
    const made = shop({ pause: 20 }); const answers = await Promise.all([made.pay(TOKEN), made.pay(TOKEN), made.pay('tok_another_one')]);
    assert.equal(made.asked.length, 1); assert.deepEqual(answers.map(({ body }) => body['status'] ?? body['error']).sort(), ['busy', 'busy', 'paid']);
  });
  it('is a new try, also while the bank\'s page of the last one is open; without a token that page is opened again, for ten minutes', async (t) => {
    const made = shop({ verdict: 'bank' }); await made.pay(TOKEN); await made.pay('tok_another_one'); assert.deepEqual(made.asked.map((one) => one['cardToken']), [TOKEN, 'tok_another_one']);
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const { body } = await made.pay(); assert.deepEqual([body['next'].url, made.asked.length], ['https://bank.example/s2', 2]);
    t.mock.timers.tick(11 * 60 * 1000); assert.deepEqual([(await made.pay()).body['next'].url, made.asked.length], ['https://bank.example/s3', 3]);
  });
  it('is written down nowhere', async (t) => {
    const lines: string[] = []; for (const name of ['error', 'warn', 'log'] as const) t.mock.method(console, name, (...given: unknown[]) => { lines.push(given.map(String).join(' ')); });
    const made = shop(); await made.pay(TOKEN); const bad = shop({ verdict: 'used' }); await bad.pay(TOKEN);
    assert.doesNotMatch(JSON.stringify([made.saved, bad.saved, lines]), new RegExp(TOKEN));
  });
  it('is not needed: without one the customer pays on the provider\'s page', async () => {
    const { body } = await shop().pay(); assert.match(body['next'].url, /bank\.example/);
  });
});

describe('payment only', () => {
  const order: Partial<CheckoutOrder> = { addresses: { options: [{ id: 'home', name: 'Home' }], fields: ['city'] }, delivery: { options: [{ id: 'fast', name: 'Fast', amount: 100 }] } };
  // What a handler throws is caught by the route, so what was asked is written down instead.
  const heard: string[] = []; const checkout: Partial<CheckoutOptions> = { address: () => { heard.push('address'); return undefined; }, deliver: () => { heard.push('delivery'); } };
  it('shows no address and no delivery, waits for neither, and takes neither', async () => {
    const made = shop({ order, checkout: { ...checkout, only: 'payment' } }); const { body } = await made.ask('session?order=1');
    assert.deepEqual([body['only'], 'addresses' in body, 'delivery' in body], ['payment', false, false]);
    await made.ask('delivery', { order: '1', option: 'fast' }); await made.ask('address', { order: '1', option: 'home' }); assert.deepEqual(heard, []);
    assert.deepEqual((await made.pay(TOKEN)).body, { status: 'paid' });
  });
  it('is not the rule: otherwise they are asked for first', async () => { assert.deepEqual((await shop({ order, checkout }).pay(TOKEN)).body, { error: 'incomplete' }); });
});

describe('the engine', () => {
  const ready = async (made = shop()) => { const client = made.browser(); await client.load(); client.select('card'); return { made, client }; };
  it('takes the token from the form, and shows meanwhile that the card is being encrypted', async () => {
    const { made, client } = await ready(); const phases: string[] = []; client.subscribe(({ phase }) => { if (phases.at(-1) !== phase) phases.push(phase); });
    client.useCard({ check: () => true, token: async () => TOKEN }); await client.pay();
    assert.deepEqual(phases, ['ready', 'securing', 'starting', 'paid']); assert.equal(made.asked[0]!['cardToken'], TOKEN);
    assert.doesNotMatch(JSON.stringify(client.state), new RegExp(TOKEN));
  });
  it('sends nothing while the card is not finished, and says so when no token could be made', async () => {
    const { made, client } = await ready(); client.useCard({ check: () => false, token: () => assert.fail() }); await client.pay(); assert.deepEqual([client.state.phase, made.asked.length], ['ready', 0]);
    client.useCard({ check: () => true, token: async () => { throw new Error('no'); } }); await client.pay(); assert.deepEqual([client.state.phase, client.state.problem, made.asked.length], ['ready', 'card', 0]);
  });
  it('shows why a card was refused, and lets the customer try another', async () => {
    const { made, client } = await ready(shop({ verdict: { code: '51', message: 'DECLINED' } })); client.useCard({ check: () => true, token: async () => TOKEN });
    await client.pay(); assert.deepEqual([client.state.phase, client.state.problem], ['failed', 'insufficient_funds']);
    made.say.verdict = 'ok'; await client.pay(); assert.equal(client.state.phase, 'paid');
  });
  it('goes to the provider\'s page when the fields do not work here, also after loading again', async () => {
    const { made, client } = await ready(); client.withoutFields(); assert.ok(client.state.methods.every(({ fields }) => !fields));
    await client.load(); assert.ok(client.state.methods.every(({ fields }) => !fields)); client.select('card'); await client.pay(); assert.equal(made.left.length, 1); assert.equal(made.asked[0]!['cardToken'], undefined);
  });
  it('presses pay once, however often it is pressed', async () => {
    const { made, client } = await ready(shop({ pause: 10 })); let made2 = 0; client.useCard({ check: () => true, token: async () => { made2 += 1; return TOKEN; } });
    await Promise.all([client.pay(), client.pay(), client.pay()]); assert.deepEqual([made2, made.asked.length, client.state.phase], [1, 1, 'paid']);
  });
});
