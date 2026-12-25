import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Payments, type PaymentsOptions } from 'bridrail-fintech';
import { startSimulator, type Simulator } from 'bridrail-fintech/testing';
import { createCheckout, missing, type CheckoutState } from '../src/headless.ts';
import { checkoutRoute, type CheckoutOptions, type CheckoutOrder, type OrderChange } from '../src/server.ts';

const SHOP = 'https://shop.example';
const credentials: Record<string, Record<string, string>> = {
  moyasar: { secretKey: 'sk_test_moyasar', webhookSecret: 'moyasar-token' }, tap: { secretKey: 'sk_test_tap' }, clickpay: { serverKey: 'SKEYclickpay', profileId: '70303' }, paytabs: { serverKey: 'SKEYpaytabs', profileId: '70303', region: 'SA' },
  paylink: { secretKey: 'paylink-secret', apiId: 'APP_ID_1', webhookSecret: 'paylink-token' }, tabby: { secretKey: 'sk_test_tabby', merchantCode: 'shop', region: 'SA', webhookSecret: 'tabby-token' }, mock: {},
};
const basket = (change: Partial<CheckoutOrder> = {}): CheckoutOrder => ({
  amount: 24900, currency: 'SAR', country: 'SA', description: 'Two finjans', items: [{ name: 'Finjan', quantity: 2, unitAmount: 12450, category: 'Home' }],
  customer: { firstName: 'Noura', lastName: 'Alqahtani', email: 'noura@example.com', phone: '+966501234567', registeredAt: '2025-01-02' }, shipping: { line1: 'Olaya Street 12', city: 'Riyadh', postalCode: '12211', country: 'SA' }, ...change,
});

let simulator: Simulator;
let deliver: (request: Request) => Promise<Response> = async () => new Response(null, { status: 500 });
// A new one for each test: like Tap itself, it answers a key that it knows with the payment it already made.
beforeEach(async () => {
  simulator = await startSimulator(0, {
    webhooks: { moyasar: { url: `${SHOP}/api/checkout/webhook/moyasar`, secret: 'moyasar-token' }, paylink: { url: `${SHOP}/api/checkout/webhook/paylink`, secret: 'paylink-token' }, tabby: { url: `${SHOP}/api/checkout/webhook/tabby`, secret: 'tabby-token' } },
    deliver: async (url, init) => deliver(new Request(url as string, init)),
  });
});
afterEach(() => simulator.close());

/** A whole shop. Everything a merchant would write is `order` and `save`: nothing in it knows a provider. */
function shop(providers: string[], options: { order?: CheckoutOrder; checkout?: Partial<CheckoutOptions>; payments?: Partial<PaymentsOptions> } = {}) {
  const orders = new Map<string, CheckoutOrder>([['R-1001', options.order ?? basket()]]);
  const saved: OrderChange[] = [];
  const payments = new Payments({ providers: Object.fromEntries(providers.map((id) => [id, { credentials: credentials[id]! }])), fetch: simulator.fetch, sleep: async () => {}, ...options.payments });
  const route = checkoutRoute(payments, {
    url: `${SHOP}/api/checkout`, resultUrl: (id) => `${SHOP}/orders/${id}`,
    order: (id) => orders.get(id), save: (id, change) => { saved.push(change); orders.set(id, { ...orders.get(id)!, attempts: change.attempts, status: change.status }); }, ...options.checkout,
  });
  deliver = route;
  let left: { url: string; type: string } | undefined;
  const states: CheckoutState['phase'][] = [];
  const browser = () => {
    const client = createCheckout({ order: 'R-1001', endpoint: `${SHOP}/api/checkout`, fetch: (async (url: string, init: RequestInit) => route(new Request(url, { ...init, headers: { ...init.headers as object, ...(init.method === 'POST' ? { origin: SHOP } : {}) } }))) as typeof fetch, leave: (next) => { left = next; }, waits: [0, 1, 1, 1, 1] });
    client.subscribe(({ phase }) => { if (states.at(-1) !== phase) states.push(phase); });
    return client;
  };
  /** What the customer does on the provider's page. Returns where the browser ends up. */
  const atProvider = async (choice: 'paid' | 'declined' | 'left') => {
    const answer = await fetch(left!.url, { method: 'POST', body: new URLSearchParams({ do: choice }), redirect: 'manual' });
    const posted = /action="([^"]+)"/.exec(await answer.text())?.[1];
    const back = answer.headers.get('location') ?? posted!;
    const landed = await route(new Request(back, posted ? { method: 'POST', body: new URLSearchParams({ tranRef: 'x' }) } : {}));
    assert.equal(landed.status, 303);
    return landed.headers.get('location');
  };
  return { payments, orders, saved, route, browser, states, atProvider, order: () => orders.get('R-1001')!, left: () => left };
}

describe('one shop, any provider: only the configuration changes', () => {
  for (const provider of ['moyasar', 'tap', 'clickpay', 'paytabs', 'paylink', 'tabby']) {
    it(`pays, and refunds, with ${provider}`, async () => {
      const { payments, browser, atProvider, order, saved, states } = shop([provider]);
      const client = browser();
      await client.load();
      assert.equal(client.state.phase, 'ready');
      assert.ok(client.state.methods.length > 0);
      await client.pay();
      assert.equal(client.state.phase, 'leaving');
      assert.equal(await atProvider('paid'), `${SHOP}/orders/R-1001`);
      const back = browser();
      await back.load();
      assert.equal(back.state.phase, 'paid', states.join(' → '));
      assert.equal(order().status, 'paid');
      const payment = await payments.retrieve(saved.at(-1)!.payment!.id);
      assert.deepEqual([payment.provider, payment.status, payment.amount], [provider, 'succeeded', 24900]);
      const refund = payments.refund({ paymentId: payment.id });
      if (provider === 'paylink') { await assert.rejects(refund, /does not support/); return; }
      assert.equal((await refund).status, 'succeeded');
    });
  }
  it('takes a decline, then lets the customer pay another way', async () => {
    const { browser, atProvider, order } = shop(['tap', 'tabby']);
    const client = browser();
    await client.load();
    assert.deepEqual(client.state.methods.map(({ id }) => id), ['card', 'tabby']);
    await client.pay();
    await atProvider('declined');
    const back = browser();
    await back.load();
    assert.deepEqual([back.state.phase, back.state.problem], ['failed', 'insufficient_funds'], 'the reason, as far as the customer can do something about it');
    back.select('tabby');
    await back.pay();
    await atProvider('paid');
    await back.load();
    assert.equal(back.state.phase, 'paid');
    assert.deepEqual(order().attempts!.map(({ provider }) => provider), ['tap', 'tabby']);
  });
  it('offers what fits the order, and sends each choice to a provider that has it', async () => {
    const { browser, order } = shop(['tabby', 'tap'], { checkout: { split: { tabby: 4 } } });
    const client = browser();
    await client.load();
    assert.deepEqual(client.state.methods, [{ id: 'card', includes: ['mada', 'visa', 'mastercard', 'amex'] }, { id: 'tabby', includes: [], split: 4 }]);
    await client.pay();
    assert.equal(order().attempts![0]!.provider, 'tap');
    const without = shop(['tabby', 'tap'], { checkout: { hide: ['tabby', 'amex'], methods: ['card'] } }).browser();
    await without.load();
    assert.deepEqual(without.state.methods, [{ id: 'card', includes: ['mada', 'visa', 'mastercard'] }]);
  });
  it('is switched off and on by configuration alone', async () => {
    const methods = async (...providers: string[]) => { const client = shop(providers).browser(); await client.load(); return client.state.methods.map(({ id }) => id).join(' '); };
    assert.equal(await methods('moyasar', 'tabby'), 'card tabby');
    assert.equal(await methods('moyasar'), 'card');
    assert.equal(await methods('tabby'), 'tabby');
    assert.equal(await methods('paylink'), 'card stc_pay urpay tabby tamara');
  });
});

describe('money rules of the checkout', () => {
  it('learns of a payment from the webhook when the customer never comes back', async () => {
    for (const provider of ['moyasar', 'tap', 'clickpay', 'paylink', 'tabby']) {
      const { browser, order, left } = shop([provider]);
      const client = browser();
      await client.load(); await client.pay();
      await fetch(left()!.url, { method: 'POST', body: new URLSearchParams({ do: 'paid' }), redirect: 'manual' });
      for (let i = 0; i < 100 && order().status !== 'paid'; i++) await new Promise((done) => { setTimeout(done, 10); });
      assert.equal(order().status, 'paid', provider);
    }
  });
  it('never takes an order twice: a second press, a second tab, a paid order', async () => {
    let made = 0;
    const { browser, atProvider, order, route } = shop(['tap'], { payments: { fetch: (async (url: string, init: RequestInit) => { if (init.method === 'POST') made += 1; return simulator.fetch(url, init); }) as typeof fetch } });
    const [one, two] = [browser(), browser()];
    await one.load(); await two.load();
    await Promise.all([one.pay(), two.pay()]);
    assert.deepEqual([order().attempts!.length, made], [1, 1]);
    await atProvider('paid');
    const again = await route(new Request(`${SHOP}/api/checkout/pay`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ order: 'R-1001', method: 'card' }) }));
    assert.deepEqual(await again.json(), { status: 'paid' });
    assert.equal(order().attempts!.length, 1);
  });
  it('stops when a provider never answers, until it is known what happened', async () => {
    let silent = true;
    const { browser, order, payments } = shop(['tap', 'tabby'], { payments: { fetch: (async (url: string, init: RequestInit) => { if (silent && init.method === 'POST') throw new DOMException('late', 'TimeoutError'); return simulator.fetch(url, init); }) as typeof fetch } });
    const client = browser();
    await client.load(); await client.pay();
    assert.equal(client.state.phase, 'unresolved');
    silent = false;
    client.select('tabby'); await client.pay();
    await client.load();
    assert.equal(client.state.phase, 'unresolved');
    assert.equal(order().attempts!.length, 1);
    assert.equal(payments.providers.length, 2);
  });
  it('does not sell again what was refunded, or what was paid at another price', async () => {
    const first = shop(['moyasar']);
    let client = first.browser();
    await client.load(); await client.pay(); await first.atProvider('paid'); await client.load();
    await first.payments.refund({ paymentId: first.saved.at(-1)!.payment!.id });
    await client.load();
    assert.equal(client.state.phase, 'refunded');
    await client.pay();
    assert.equal(first.order().attempts!.length, 1);

    const second = shop(['moyasar']);
    client = second.browser();
    await client.load(); await client.pay();
    second.orders.set('R-1001', { ...second.order(), amount: 30000 });
    await second.atProvider('paid'); await client.load();
    assert.equal(client.state.phase, 'unresolved');
    assert.equal(second.saved.at(-1)!.payment!.amount, 24900);
  });
  it('tells the shop when a customer managed to pay twice', async () => {
    const { browser, saved, left, route } = shop(['tap']);
    const client = browser();
    await client.load(); await client.pay();
    const old = left()!.url;
    // Back in the shop without paying, a new page is opened. The old one still is, in another tab.
    await route(new Request(`${SHOP}/api/checkout/return?order=R-1001`));
    await client.load(); await client.pay();
    assert.notEqual(left()!.url, old);
    for (const url of [old, left()!.url]) await fetch(url, { method: 'POST', body: new URLSearchParams({ do: 'paid' }), redirect: 'manual' });
    await route(new Request(`${SHOP}/api/checkout/session?order=R-1001`));
    assert.equal(saved.find(({ paidAgain }) => paidAgain)?.paidAgain?.length, 1);
    assert.equal(saved.at(-1)!.status, 'paid');
  });
  it('refuses on the server too, whatever a browser asks for', async () => {
    const ask = async ({ route }: ReturnType<typeof shop>) => (await (await route(new Request(`${SHOP}/api/checkout/pay`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ order: 'R-1001', method: 'card' }) }))).json()).status;
    const lost = shop(['tap'], { order: basket({ status: 'unresolved', attempts: [{ method: 'card', at: '2026-12-23T00:00:00Z', provider: 'tap' }] }) });
    assert.equal(await ask(lost), 'unresolved');
    const slow = shop(['mock'], { order: basket({ amount: 24902, attempts: [{ method: 'card', at: '2026-12-23T00:00:00Z', provider: 'mock', paymentId: `mock:${Buffer.from('{"a":24902,"c":"SAR","r":"R-1001"}').toString('base64url')}` }] }) });
    assert.equal(await ask(slow), 'processing');
  });
  it('keeps an order refunded when its provider goes on calling the payment paid', async () => {
    const { browser, atProvider, orders, order, route } = shop(['clickpay']);
    const client = browser();
    await client.load(); await client.pay(); await atProvider('paid');
    orders.set('R-1001', { ...order(), status: 'refunded' });
    assert.equal((await (await route(new Request(`${SHOP}/api/checkout/status?order=R-1001`))).json()).status, 'refunded');
    assert.equal(order().status, 'refunded');
  });
  it('shows the truth on arrival: the order is settled before the customer is sent back', async () => {
    const { browser, atProvider, order } = shop(['paylink']);
    const client = browser();
    await client.load(); await client.pay();
    deliver = async () => new Response(null, { status: 500 });
    await atProvider('paid');
    assert.equal(order().status, 'paid');
  });
  it('keeps what was learned while it was asking', async () => {
    const id = `mock:${Buffer.from('{"a":24900,"c":"SAR","r":"R-1001","s":"requires_action"}').toString('base64url')}`;
    const first = { method: 'card', at: '1', provider: 'mock', paymentId: id };
    const later = { method: 'card', at: '2', provider: 'mock', paymentId: `${id}x` };
    let kept: OrderChange | undefined;
    // The customer's page asked while the order was open; by the time of the answer, a webhook had settled it.
    const { route } = shop(['mock'], { checkout: { order: (_id, request) => (request ? basket({ attempts: [first] }) : basket({ attempts: [first, later], status: 'paid' })), save: (_id, change) => { kept = change; } } });
    const { status } = await (await route(new Request(`${SHOP}/api/checkout/status?order=R-1001`))).json();
    assert.deepEqual([status, kept], ['paid', undefined]);
  });
  it('never lets a slow answer undo a newer one', async () => {
    const { route, orders, order, browser, atProvider } = shop(['tap']);
    const client = browser();
    await client.load(); await client.pay();
    const { attempts } = order();
    await atProvider('paid'); await client.load();
    const newer = { method: 'tabby', at: '2026-12-23T00:00:00Z', paymentId: attempts![0]!.paymentId!, provider: 'tap' };
    orders.set('R-1001', { ...order(), attempts: [...attempts!, newer] });
    await route(new Request(`${SHOP}/api/checkout/status?order=R-1001`));
    assert.deepEqual([order().status, order().attempts!.length], ['paid', 2]);
  });
  it('takes the amount from the shop and believes nothing the browser says', async () => {
    const { route, order } = shop(['tap']);
    const post = (body: object, headers: Record<string, string> = {}) => route(new Request(`${SHOP}/api/checkout/pay`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }));
    assert.equal((await post({ order: 'R-1001', method: 'card' }, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await post({ order: 'R-1001', method: 'card' }, { 'content-type': 'text/plain' })).status, 403);
    assert.equal((await post({ order: 'R-2', method: 'card' })).status, 404);
    assert.equal((await post({ order: 'R-1001', method: 'tabby' })).status, 409);
    const forged = await post({ order: 'R-1001', method: 'card', amount: 1 });
    assert.deepEqual([forged.status, await forged.json(), order().attempts], [409, { error: 'changed' }, undefined], 'another amount is not taken, and nothing was started');
    const answer = await (await post({ order: 'R-1001', method: 'card', provider: 'mock' })).json();
    assert.match(answer.next.url, /^http:\/\/127\.0\.0\.1/);
    assert.equal(order().attempts!.length, 1);
    const session = JSON.stringify(await (await route(new Request(`${SHOP}/api/checkout/session?order=R-1001`))).json());
    for (const secret of ['noura@example.com', '+966501234567', 'sk_test_tap', '"provider"']) assert.ok(!session.includes(secret), secret);
  });
  it('refuses a webhook that is not genuine', async () => {
    const { route, order } = shop(['tap']);
    const quiet = console.error; console.error = () => {};
    const answer = await route(new Request(`${SHOP}/api/checkout/webhook/tap`, { method: 'POST', body: '{"id":"chg_1","status":"CAPTURED"}', headers: { hashstring: 'no' } }));
    console.error = quiet;
    assert.equal(answer.status, 401);
    assert.equal(order().status, undefined);
  });
});

describe('choosing the delivery', () => {
  const options = [{ id: 'standard', name: 'Standard', amount: 0 }, { id: 'express', name: 'Express', amount: 2000 }];
  const make = (change: Partial<CheckoutOrder> = {}, checkout: Partial<CheckoutOptions> = {}) => {
    const asked: string[] = [];
    const made = shop(['moyasar'], { order: basket({ delivery: { chosen: 'standard', options }, ...change }), checkout: { deliver: (id, chosen) => { asked.push(chosen); const order = made.orders.get(id)!; made.orders.set(id, { ...order, amount: 24900 + options.find((option) => option.id === chosen)!.amount, delivery: { chosen, options } }); }, ...checkout } });
    return { ...made, asked };
  };
  const send = (route: ReturnType<typeof shop>['route'], body: object, headers: Record<string, string> = {}) => route(new Request(`${SHOP}/api/checkout/delivery`, { method: 'POST', headers: { 'content-type': 'application/json', origin: SHOP, ...headers }, body: JSON.stringify(body) }));
  it('changes the amount in the shop, shows it, and takes exactly that', async () => {
    const { browser, atProvider, order, states } = make();
    const client = browser();
    await client.load();
    assert.equal(client.state.session!.delivery!.chosen, 'standard');
    await client.deliver('express');
    assert.deepEqual([client.state.session!.order.amount, client.state.session!.delivery!.chosen, client.state.phase], [26900, 'express', 'ready']);
    assert.ok(states.includes('updating'));
    await client.pay(); await atProvider('paid');
    const back = browser(); await back.load();
    assert.deepEqual([back.state.phase, order().status, order().attempts!.length], ['paid', 'paid', 1]);
    assert.deepEqual([back.state.session!.fixed, back.state.session!.delivery!.options.map(({ id }) => id)], [true, ['express']], 'a paid order offers no other delivery');
  });
  it('is over once a payment was started: that payment is for the old amount', async () => {
    const { browser, route, asked, order } = make();
    const client = browser();
    await client.load(); await client.pay();
    const answer = await (await send(route, { order: 'R-1001', option: 'express' })).json() as { delivery?: unknown; order: { amount: number } };
    assert.deepEqual([asked, answer.delivery, answer.order.amount, order().amount], [[], { chosen: 'standard', options: [options[0]] }, 24900, 24900]);
  });
  it('takes only what the order offers, from the shop\'s own page, and only where the shop allows it', async () => {
    const { route, asked } = make();
    await send(route, { order: 'R-1001', option: 'free-forever' }); await send(route, { order: 'R-1001', option: { id: 'express' } }); await send(route, { order: 'R-1001', option: 'express', amount: 1 }, { 'content-type': 'text/plain' });
    assert.equal((await send(route, { order: 'R-1001', option: 'express' }, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await send(route, { order: 'nobody', option: 'express' })).status, 404);
    assert.deepEqual(asked, []);
    const plain = make({}, { deliver: undefined as never });
    const client = plain.browser(); await client.load();
    assert.equal(client.state.session!.delivery, undefined);
  });
  it('sends nothing for the one that already applies, and nothing while a change is on its way', async () => {
    const { browser, asked, orders } = make();
    const client = browser(); await client.load();
    await client.deliver('standard'); await client.deliver('unknown');
    const changing = client.deliver('express'); await client.pay(); await client.deliver('standard'); await changing;
    assert.deepEqual([asked, orders.get('R-1001')!.attempts], [['express'], undefined]);
  });
  it('says so when the shop could not save it, and keeps the old amount', async () => {
    const { browser } = make({}, { deliver: () => { throw new Error('the database is away'); } });
    const client = browser(); await client.load(); await client.deliver('express');
    assert.deepEqual([client.state.phase, client.state.problem, client.state.session!.order.amount], ['ready', 'delivery', 24900]);
  });
  it('never sends the list of deliveries to a provider', async () => {
    const sent: string[] = [];
    const made = shop(['moyasar'], { order: basket({ delivery: { chosen: 'standard', options } }), payments: { fetch: (async (url: string, init: RequestInit) => { sent.push(String(init?.body ?? '')); return simulator.fetch(url, init); }) as typeof fetch } });
    const client = made.browser(); await client.load(); await client.pay();
    assert.ok(sent.length > 0 && sent.every((body) => !body.includes('Express')));
  });
});

describe('where the order goes', () => {
  const fields = ['firstName', 'phone', 'line1', 'city'] as const;
  const make = (chosen?: string, more: Partial<CheckoutOptions> = {}) => {
    const heard: unknown[] = [];
    const saved = [{ id: 'home', name: 'Home', note: 'Khobar' }];
    const made = shop(['moyasar'], { order: basket({ addresses: { ...(chosen ? { chosen } : {}), options: saved, fields: [...fields] }, preferred: 'card' }), checkout: { address: (id, to) => {
      heard.push(to);
      if ('details' in to) { const wrong = fields.filter((field) => !to.details[field]); if (wrong.length > 0) return { wrong }; saved.push({ id: 'new', name: to.details.line1!, note: to.details.city! }); }
      const order = made.orders.get(id)!; made.orders.set(id, { ...order, addresses: { ...order.addresses!, chosen: 'option' in to ? to.option : 'new', options: saved } });
      return undefined;
    }, ...more } });
    return { ...made, heard };
  };
  it('cannot be paid without one, whatever a browser asks for, and then can', async () => {
    const { browser, route, order, atProvider } = make();
    const client = browser(); await client.load();
    assert.deepEqual(missing(client.state), ['address']);
    const answer = await route(new Request(`${SHOP}/api/checkout/pay`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ order: 'R-1001', method: 'card' }) }));
    assert.deepEqual([answer.status, await answer.json(), order().attempts], [409, { error: 'incomplete' }, undefined]);
    await client.pay(); assert.equal(client.state.problem, 'incomplete');
    await client.ship('home');
    assert.deepEqual([missing(client.state), client.state.session!.addresses!.chosen], [[], 'home']);
    await client.pay(); await atProvider('paid');
    const back = browser(); await back.load();
    assert.deepEqual([back.state.phase, back.state.session!.addresses], ['paid', { chosen: 'home', options: [{ id: 'home', name: 'Home', note: 'Khobar' }] }]);
  });
  it('takes a new one only once the shop agrees, and says which fields it did not like', async () => {
    const { browser, heard } = make();
    const client = browser(); await client.load();
    await client.ship({ firstName: ' Noura ', phone: '', line1: 'Olaya 12', city: 'x'.repeat(500), isAdmin: 'yes' } as never);
    assert.deepEqual([client.state.phase, client.state.problem, client.state.wrong], ['ready', 'address', ['phone']]);
    assert.deepEqual(heard[0], { details: { firstName: 'Noura', phone: '', line1: 'Olaya 12', city: 'x'.repeat(200) } }, 'only what was asked for, trimmed and short');
    await client.ship({ firstName: 'Noura', phone: '0501234567', line1: 'Olaya 12', city: 'Riyadh' });
    assert.deepEqual([client.state.problem, client.state.wrong, client.state.session!.addresses!.chosen], [undefined, undefined, 'new']);
  });
  it('is not for sale to a stranger: an address that is not on the list, or after a payment began', async () => {
    const { route, heard, browser } = make('home');
    const send = (body: object, headers = {}) => route(new Request(`${SHOP}/api/checkout/address`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ order: 'R-1001', ...body }) }));
    await send({ option: 'someone-else' }); await send({ option: ['home'] }); await send({ details: 'home' });
    assert.equal((await send({ option: 'home' }, { origin: 'https://evil.example' })).status, 403);
    const client = browser(); await client.load(); await client.pay();
    await send({ option: 'home' }); await client.ship('home');
    assert.deepEqual(heard, []);
  });
});

describe('a provider that needs to know the customer', () => {
  for (const provider of ['tap', 'paylink', 'tabby']) it(`${provider} is offered before they have said who they are, and is asked nothing until then`, async () => {
    const sent: string[] = [];
    const { customer, shipping, ...unknown } = basket({ addresses: { options: [], fields: ['phone'] } });
    const made = shop([provider], { order: unknown, checkout: { address: (id) => { made.orders.set(id, { ...made.orders.get(id)!, customer: customer!, shipping: shipping!, addresses: { chosen: 'a', options: [{ id: 'a', name: 'Home' }] } }); } }, payments: { fetch: (async (url: string, init: RequestInit) => { sent.push(String(url)); return simulator.fetch(url, init); }) as typeof fetch } });
    const client = made.browser(); await client.load();
    assert.deepEqual([client.state.phase, client.state.methods.length > 0, missing(client.state), sent], ['ready', true, ['address'], []]);
    await client.pay(); assert.deepEqual([client.state.problem, sent], ['incomplete', []]);
    await client.ship({ phone: '0501234567' }); await client.pay();
    assert.equal(client.state.phase, 'leaving');
  });
});

describe('what the customer agreed to', () => {
  it('is the total on the button: when the order changed elsewhere, they are asked again', async () => {
    const { browser, orders, order } = shop(['tap']);
    const client = browser(); await client.load();
    orders.set('R-1001', { ...order(), amount: 30000 });
    await client.pay();
    assert.deepEqual([client.state.phase, client.state.problem, client.state.session!.order.amount, order().attempts], ['ready', 'changed', 30000, undefined]);
    await client.pay();
    assert.deepEqual([client.state.phase, order().attempts!.length], ['leaving', 1]);
  });
  it('is asked about again when they come back by the back button or close the window', async () => {
    const { route } = shop(['tap']);
    let back = () => {}; let left = 0; let stopped = 0;
    const client = createCheckout({ order: 'R-1001', endpoint: `${SHOP}/api/checkout`, waits: [0, 1, 1, 1, 1], fetch: ((url: string, init: RequestInit) => route(new Request(url, init))) as typeof fetch, platform: { leave: () => { left += 1; }, onReturn: (tell) => { back = tell; return () => { stopped += 1; }; } } });
    await client.load(); await client.pay();
    assert.deepEqual([client.state.phase, left], ['leaving', 1]);
    back();
    for (let i = 0; i < 200 && client.state.phase !== 'failed'; i++) await new Promise((done) => { setTimeout(done, 5); });
    assert.deepEqual([client.state.phase, client.state.problem, stopped], ['failed', 'open', 1]);
  });
});
