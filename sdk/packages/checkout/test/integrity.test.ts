// Attacks on the money: races, crashes, lost answers, providers that are away. Each test is something that happens in a
// real shop sooner or later. The providers here are puppets, so that every moment can be chosen.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PaymentError, Payments, type Connector, type Payment, type ProviderPayment } from 'bridrail-fintech';
import { createCheckout } from '../src/headless.ts';
import { judge, merge, winner } from '../src/rules.ts';
import { checkoutRoute, type CheckoutOptions, type CheckoutOrder, type OrderChange } from '../src/server.ts';

const SHOP = 'https://shop.example';
const pause = (ms = 0) => new Promise<void>((done) => { setTimeout(done, ms); });

/** A provider whose every move the test decides. */
class Puppet {
  readonly sales = new Map<string, ProviderPayment>();
  readonly calls: string[] = [];
  /** Runs before an answer. Throw to fail, wait to be slow. */
  before: (operation: string, id?: string) => Promise<void> | void = () => {};
  readonly id: string; readonly connector: Connector; #next = 0;
  constructor(id: string, change: Partial<Connector['capabilities']> = {}, lookup = true) {
    this.id = id;
    const seen = (sale: ProviderPayment | undefined): ProviderPayment => { if (!sale) throw new PaymentError('not_found', 'no such payment'); return { ...sale }; };
    const act = async <T>(operation: string, id: string | undefined, work: () => T): Promise<T> => { this.calls.push(operation); await this.before(operation, id); return work(); };
    this.connector = {
      id, name: id, credentials: [],
      capabilities: { countries: ['SA'], currencies: ['SAR'], paymentMethods: ['card', 'mada'], checkout: 'redirect', authorize: true, partialCapture: true, partialRefund: true, webhook: { signature: 'none' }, ...change } as Connector['capabilities'],
      create: (request) => { const made: ProviderPayment = { id: `${id}-${++this.#next}`, status: 'requires_action', amount: request.amount, currency: request.currency, reference: request.reference, nextAction: { type: 'redirect', url: `https://pay.example/${id}-${this.#next}` } }; return act('create', undefined, () => { this.sales.set(made.id, made); return { ...made }; }); },
      retrieve: (sale) => act('retrieve', sale, () => { const { nextAction: _, ...plain } = seen(this.sales.get(sale)); return plain; }),
      capture: ({ id: sale }) => act('capture', sale, () => this.set(sale, 'succeeded')),
      void: ({ id: sale }) => act('void', sale, () => this.set(sale, 'voided')),
      ...(lookup ? { findByReference: (reference: string) => act('findByReference', undefined, () => { const found = [...this.sales.values()].find((sale) => sale.reference === reference); return found && { ...found }; }) } : {}),
      verifyWebhook: async (hook) => { const { event, sale } = JSON.parse(hook.body) as { event: string; sale: string }; return { id: event, payment: { ...this.sales.get(sale)! } }; },
    } as Connector;
  }
  set(sale: string, status: ProviderPayment['status']): ProviderPayment { const now = { ...this.sales.get(sale)!, status }; this.sales.set(sale, now); return { ...now }; }
  count(operation: string): number { return this.calls.filter((call) => call === operation).length; }
}

function shop(puppets: Puppet[], options: { checkout?: Partial<CheckoutOptions>; order?: Partial<CheckoutOrder>; slowDatabase?: number; timeoutMs?: number } = {}) {
  let row: CheckoutOrder = { amount: 24900, currency: 'SAR', country: 'SA', ...options.order };
  const saved: OrderChange[] = [];
  const payments = () => new Payments({ providers: Object.fromEntries(puppets.map(({ id }) => [id, {}])), connectors: puppets.map(({ connector }) => connector), sleep: async () => {}, maxRetries: 0 });
  const make = () => checkoutRoute(payments(), {
    url: `${SHOP}/api/checkout`, resultUrl: (id) => `${SHOP}/orders/${id}`,
    order: async (id) => { const copy = structuredClone(row); await pause(options.slowDatabase); return id === '1' ? copy : undefined; },
    save: async (_id, change) => { await pause(options.slowDatabase); saved.push(structuredClone(change)); row = { ...row, attempts: structuredClone(change.attempts), status: change.status }; },
    ...options.checkout,
  });
  let route = make();
  const ask = async (path: string, body?: object) => { const answer = await route(new Request(`${SHOP}/api/checkout/${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})); return { status: answer.status, body: answer.headers.get('content-type')?.includes('json') ? await answer.json() as Record<string, any> : {} }; };
  return {
    saved, ask, row: () => row, change: (next: Partial<CheckoutOrder>) => { row = { ...row, ...next }; }, route: () => route,
    /** The process dies and a new one starts. What was in memory is gone. */
    restart: () => { route = make(); },
    pay: (method = 'card') => ask('pay', { order: '1', method }),
    status: () => ask('status?order=1'), session: () => ask('session?order=1'),
    webhook: (puppet: Puppet, sale: string, event = `e-${Math.random()}`) => ask(`webhook/${puppet.id}`, { event, sale }),
  };
}
const lost = () => { throw new PaymentError('ambiguous_outcome', 'no answer', { outcome: 'unknown' }); };
const away = () => { throw new PaymentError('provider_unavailable', 'away'); };

describe('a paid order', () => {
  it('stays paid when the webhook lands while another payment is being started', async () => {
    const tap = new Puppet('tap'); const made = shop([tap]);
    await made.pay();
    tap.set('tap-1', 'failed'); await made.status();
    // The customer starts over. While the provider thinks, the first payment turns out to be paid after all.
    tap.before = async (operation) => { if (operation === 'create') { tap.set('tap-1', 'succeeded'); assert.equal((await made.webhook(tap, 'tap-1')).status, 200); } };
    const second = await made.pay();
    assert.equal(made.row().status, 'paid', 'the shop still knows that it was paid');
    assert.deepEqual([second.body['status'], second.body['next']], ['paid', undefined], 'and the customer is not sent to pay again');
  });
  it('is told to the shop once, however many ask at the same moment and however slow its database is', async () => {
    const tap = new Puppet('tap'); const made = shop([tap], { slowDatabase: 4 });
    await made.pay();
    tap.before = () => pause(Math.random() * 6);
    const asks = Array.from({ length: 12 }, async (_, at) => { await pause(at * 2); if (at === 4) tap.set('tap-1', 'succeeded'); return at % 2 ? made.webhook(tap, 'tap-1') : made.status(); });
    await Promise.all(asks);
    const turns = made.saved.filter((change, at) => change.status === 'paid' && made.saved[at - 1]?.status !== 'paid');
    assert.equal(turns.length, 1, `it turned paid ${turns.length} times`);
    assert.ok(!made.saved.some((change, at) => change.status !== 'paid' && made.saved.slice(0, at).some(({ status }) => status === 'paid')), 'and never turned back');
    assert.equal(made.row().status, 'paid');
  });
  it('is not turned back by a slow write that was already on its way', async () => {
    const tap = new Puppet('tap'); const made = shop([tap], { checkout: { save: async (_id, change) => { if (change.status === 'processing') await pause(30); made.saved.push(change); made.change({ attempts: change.attempts, status: change.status }); } } });
    await made.pay(); tap.set('tap-1', 'processing');
    const slow = made.status(); await pause(10);
    tap.set('tap-1', 'succeeded'); await made.webhook(tap, 'tap-1'); await slow;
    assert.deepEqual([made.row().status, made.saved.map(({ status, before }) => `${before}>${status}`)], ['paid', ['open>open', 'open>open', 'open>processing', 'processing>paid']]);
  });
  it('is safe between servers when the shop refuses a write that came too late', async () => {
    const tap = new Puppet('tap'); let version = 0; let refused = 0;
    // Two servers, one database. The database compares before it writes.
    const servers: ReturnType<typeof shop>[] = []; let row: CheckoutOrder = { amount: 24900, currency: 'SAR', country: 'SA' };
    const checkout: Partial<CheckoutOptions> = { order: async () => { const copy = structuredClone(row); await pause(3); return copy; }, save: async (_id, change, was) => { await pause(Math.random() * 8); if (JSON.stringify([row.status, row.attempts]) !== JSON.stringify([was.status, was.attempts])) { refused += 1; return false; } version += 1; row = { ...row, attempts: change.attempts, status: change.status }; seen.push(change.status); return true; } };
    const seen: string[] = [];
    servers.push(shop([tap], { checkout }), shop([tap], { checkout }));
    await servers[0]!.pay(); tap.set('tap-1', 'processing');
    const asks = Array.from({ length: 10 }, async (_, at) => { await pause(at * 2); if (at === 3) tap.set('tap-1', 'succeeded'); return at % 2 ? servers[0]!.status() : servers[1]!.webhook(tap, 'tap-1'); });
    await Promise.all(asks);
    assert.equal(row.status, 'paid'); assert.equal(seen.filter((status) => status === 'paid').length, 1, `wrote ${seen.join(', ')}; refused ${refused}`);
  });
  it('is recognised although another provider it was tried with is away', async () => {
    const tabby = new Puppet('tabby', { offersOnly: ['tabby'], paymentMethods: ['tabby'] }); const tap = new Puppet('tap'); const made = shop([tap, tabby]);
    await made.pay('tabby'); tabby.set('tabby-1', 'failed'); await made.status(); await made.pay();
    tap.set('tap-1', 'succeeded'); tabby.before = away;
    assert.equal((await made.status()).body['status'], 'paid');
  });
  it('can still be looked at while its provider is away', async () => {
    const tap = new Puppet('tap'); const made = shop([tap]);
    await made.pay(); tap.set('tap-1', 'succeeded'); await made.status();
    tap.before = away;
    const { status, body } = await made.session();
    assert.deepEqual([status, body['status']], [200, 'paid']);
  });
});

describe('one order, one charge', () => {
  it('takes one of two reservations and lets the other go', async () => {
    const [tabby, tamara] = [new Puppet('tabby', { offersOnly: ['tabby'], paymentMethods: ['tabby'] }), new Puppet('tamara', { offersOnly: ['tamara'], paymentMethods: ['tamara'] })];
    const made = shop([tabby, tamara]);
    await made.pay('tabby'); await made.pay('tamara');
    tabby.set('tabby-1', 'authorized'); tamara.set('tamara-1', 'authorized');
    const { body } = await made.status();
    assert.equal(body['status'], 'paid');
    assert.deepEqual([tabby.sales.get('tabby-1')!.status, tamara.sales.get('tamara-1')!.status], ['succeeded', 'voided'], 'the first is taken, the second is released');
    assert.ok(!made.saved.at(-1)!.paidAgain, 'so there is nothing to refund');
  });
  it('sends a customer who presses pay again back to the page that is still open', async () => {
    const tap = new Puppet('tap'); const made = shop([tap]);
    const first = await made.pay(); const again = await made.pay();
    assert.deepEqual(again.body['next'], first.body['next']);
    assert.deepEqual([tap.count('create'), made.row().attempts!.length], [1, 1], 'there is only one page that can take money');
  });
  it('sends nobody to a page for a total that changed while it was being made', async () => {
    const tap = new Puppet('tap'); const made = shop([tap]);
    tap.before = (operation) => { if (operation === 'create') made.change({ amount: 26900 }); };
    const first = await made.pay();
    assert.deepEqual([first.body['error'], first.body['next']], ['changed', undefined]);
    tap.before = () => {};
    const { body } = await made.pay();
    assert.equal(tap.sales.get('tap-2')!.amount, 26900); assert.match(body['next'].url, /tap-2/);
  });
  it('opens a new page once the customer came back from the last one, or chose another way', async () => {
    const tap = new Puppet('tap'); const made = shop([tap]);
    await made.pay();
    await made.route()(new Request(`${SHOP}/api/checkout/return?order=1`));
    await made.pay();
    assert.equal(tap.count('create'), 2);
  });
  it('does not take the last try for this one when the provider gives no answer', async () => {
    const tap = new Puppet('tap'); const made = shop([tap]);
    await made.pay(); tap.set('tap-1', 'failed'); await made.status();
    // The second request reaches the provider; its answer is lost. A search by order number finds the first payment.
    tap.before = (operation) => { if (operation === 'create') lost(); };
    const second = await made.pay();
    assert.equal(second.body['status'], 'unresolved');
    assert.equal((await made.status()).body['status'], 'unresolved', 'and it stays so: finding the old payment says nothing about the new one');
    tap.before = () => {};
    assert.equal((await made.pay()).body['status'], 'unresolved');
    assert.equal(tap.count('create'), 2, 'nothing else was started');
  });
  it('cannot be made to open payments without end', async () => {
    const tap = new Puppet('tap'); const made = shop([tap]);
    for (let at = 0; at < 60; at += 1) { await made.pay(); await made.route()(new Request(`${SHOP}/api/checkout/return?order=1`)); }
    assert.ok(tap.count('create') <= 25, `${tap.count('create')} payments were created for one order`);
  });
});

describe('a second payment', () => {
  it('is reported although the order was paid long before', async () => {
    const tap = new Puppet('tap'); const made = shop([tap]);
    await made.pay(); await made.route()(new Request(`${SHOP}/api/checkout/return?order=1`)); await made.pay();
    tap.set('tap-1', 'succeeded'); await made.status();
    tap.set('tap-2', 'succeeded'); await made.webhook(tap, 'tap-2');
    assert.deepEqual([made.saved.at(-1)!.paidAgain?.map(({ id }) => id), made.saved.at(-1)!.before], [['tap:tap-2'], 'paid']);
    const told = made.saved.length; await made.status();
    assert.equal(made.saved.length, told, 'once is enough');
  });
});

describe('when something breaks', () => {
  it('says that the payment is being checked, and never that nothing was taken, while the provider is away', async () => {
    const tap = new Puppet('tap'); const made = shop([tap]);
    await made.pay(); tap.set('tap-1', 'succeeded'); tap.before = away;
    assert.equal((await made.status()).body['status'], 'processing');
    const client = createCheckout({ order: '1', endpoint: `${SHOP}/api/checkout`, returned: true, waits: [0, 1, 1], fetch: ((url: string, init: RequestInit) => made.route()(new Request(url, init))) as typeof fetch });
    await client.load();
    assert.equal(client.state.phase, 'processing');
  });
  it('keeps a customer who came back waiting for the truth when the shop itself does not answer', async () => {
    const client = createCheckout({ order: '1', returned: true, waits: [0, 1], fetch: (async () => { throw new Error('offline'); }) as typeof fetch });
    await client.load();
    assert.notEqual(client.state.problem, 'unavailable', 'which would tell them that nothing was taken');
    assert.equal(client.state.phase, 'processing');
  });
  it('is not blocked for a day by a process that died while it was starting a payment', async (t) => {
    let now = Date.now(); t.mock.method(Date, 'now', () => now); const tap = new Puppet('tap');
    const made = shop([tap]);
    tap.before = () => new Promise(() => {});
    void made.pay(); while (tap.count('create') === 0) await pause(1); made.restart(); tap.before = () => {};
    assert.equal((await made.pay()).body['error'], 'busy', 'the order itself says that somebody is asking, although the new process knows nothing');
    assert.equal((await made.status()).body['status'], 'open');
    now += 10 * 60_000;
    const { body } = await made.pay();
    assert.match(body['next'].url, /tap-2/, 'nobody was sent to a page, and the provider says that there is no payment: the customer can go on');
    assert.equal(made.row().attempts!.length, 1);
  });
  it('waits for a person where the provider of a process that died cannot be searched, or does not answer', async (t) => {
    let now = Date.now(); t.mock.method(Date, 'now', () => now);
    for (const lookup of [false, true]) {
      const tap = new Puppet('tap', {}, lookup); const made = shop([tap]);
      tap.before = () => new Promise(() => {});
      void made.pay(); while (tap.count('create') === 0) await pause(1); made.restart(); tap.before = (operation) => { if (operation === 'findByReference') away(); };
      now += 10 * 60_000;
      assert.equal((await made.pay()).body['status'], 'unresolved'); assert.equal(tap.count('create'), 1);
      // It answers again: there is no payment, so there is nothing left to wait for.
      tap.before = () => {};
      assert.equal((await made.status()).body['status'], lookup ? 'open' : 'unresolved');
    }
  });
  it('finds the payment of a process that died, where the provider can be searched', async (t) => {
    let now = Date.now(); t.mock.method(Date, 'now', () => now); const tap = new Puppet('tap');
    const made = shop([tap]);
    const hang = new Promise<void>(() => {});
    // The provider made the payment and answered; the shop was gone by then.
    const { create } = tap.connector; (tap.connector as { create: unknown }).create = async (...given: Parameters<typeof create>) => { await create(...given); await hang; };
    void made.pay(); while (tap.count('create') === 0) await pause(1); made.restart(); (tap.connector as { create: unknown }).create = create;
    now += 10 * 60_000; tap.set('tap-1', 'succeeded');
    await made.pay();
    assert.equal((await made.status()).body['status'], 'paid');
  });
  it('can be settled by the shop when the customer never came back and no webhook arrived', async () => {
    const tap = new Puppet('tap'); const made = shop([tap]);
    await made.pay(); tap.set('tap-1', 'succeeded');
    const change = await made.route().settle('1');
    assert.deepEqual([change?.status, made.row().status], ['paid', 'paid']);
    assert.equal(await made.route().settle('nobody'), undefined);
  });
});

describe('under pressure', () => {
  it('asks a provider about one order no more than it has to', async () => {
    const tap = new Puppet('tap'); const made = shop([tap]);
    await made.pay(); tap.calls.length = 0;
    for (let at = 0; at < 50; at += 1) await made.status();
    assert.ok(tap.count('retrieve') <= 10, `${tap.count('retrieve')} questions in a moment`);
  });
  it('does not read a body without end', async () => {
    const made = shop([new Puppet('tap')]);
    let sent = 0;
    const body = new ReadableStream({ pull(control) { sent += 65_536; if (sent > 50_000_000) control.close(); else control.enqueue(new TextEncoder().encode(' '.repeat(65_536))); } });
    const answer = await made.route()(new Request(`${SHOP}/api/checkout/pay`, { method: 'POST', headers: { 'content-type': 'application/json' }, body, duplex: 'half' } as RequestInit));
    assert.equal(answer.status, 413); assert.ok(sent < 2_000_000);
  });
});

describe('starting a payment', () => {
  it('writes the try on the order before any provider hears of it, and takes it off when there was no payment', async () => {
    const tap = new Puppet('tap'); const made = shop([tap]);
    tap.before = (operation) => { if (operation === 'create') { assert.deepEqual(made.row().attempts?.map(({ asking, paymentId }) => [asking, paymentId]), [[['tap'], undefined]]); away(); } };
    assert.equal((await made.pay()).body['error'], 'provider_unavailable');
    assert.deepEqual([made.row().attempts, made.row().status], [[], 'open'], 'so the address and the delivery can still be changed');
    tap.before = () => {};
    assert.equal((await made.pay()).body['next'].url, 'https://pay.example/tap-2');
    assert.equal(made.row().attempts![0]!.asking, undefined);
  });
  it('asks no provider when the try cannot be written', async () => {
    const tap = new Puppet('tap'); const made = shop([tap], { checkout: { save: () => { throw new Error('the database is away'); } } });
    assert.equal((await made.pay()).status, 503);
    assert.equal(tap.count('create'), 0);
  });
  it('makes one page when every server is asked at the same moment, and the servers share only the order', async () => {
    const tap = new Puppet('tap'); let row: CheckoutOrder = { amount: 24900, currency: 'SAR', country: 'SA', version: 0 };
    const checkout: Partial<CheckoutOptions> = { order: async () => { const copy = structuredClone(row); await pause(Math.random() * 4); return copy; }, save: async (_id, { attempts, status }, was) => { await pause(Math.random() * 4); if (row.version !== was.version) return false; row = { ...row, attempts, status, version: Number(row.version) + 1 }; return true; } };
    tap.before = () => pause(Math.random() * 10);
    const answers = await Promise.all(Array.from({ length: 6 }, () => shop([tap], { checkout }).pay()));
    assert.equal(tap.count('create'), 1);
    assert.deepEqual([answers.filter(({ body }) => body['next']).length, answers.filter(({ body }) => body['error'] === 'busy').length], [1, 5]);
  });
  it('leads to the page that another server opened between our reading the order and our asking about it', async () => {
    const tap = new Puppet('tap'); const made = shop([tap]);
    const first = await made.pay();
    // This server read the order while the other one was still asking the provider.
    let reads = 0; const early = { ...made.row(), attempts: [{ method: 'card', at: made.row().attempts![0]!.at, asking: ['tap'] }] };
    const late = shop([tap], { checkout: { order: () => ((reads += 1) === 1 ? early : made.row()), save: (_id, change) => { made.change({ attempts: change.attempts, status: change.status }); } } });
    const second = await late.pay();
    assert.deepEqual([second.body['next'], tap.count('create')], [first.body['next'], 1]);
  });
  it('believes a webhook that is faster than the provider\'s own answer', async () => {
    const tap = new Puppet('tap'); const made = shop([tap]);
    const { create } = tap.connector; (tap.connector as { create: unknown }).create = async (...given: Parameters<typeof create>) => { const sale = await create(...given); await made.webhook(tap, sale.id); assert.equal(made.row().attempts![0]!.paymentId, 'tap:tap-1'); return sale; };
    const { body } = await made.pay();
    assert.deepEqual([body['next'].url, made.row().attempts!.length, made.row().attempts![0]!.next?.url], ['https://pay.example/tap-1', 1, 'https://pay.example/tap-1']);
  });
  it('asks no provider for a total that changed since the customer saw it, not even by a moment', async () => {
    const tap = new Puppet('tap'); const made = shop([tap]); let reads = 0;
    const late = shop([tap], { checkout: { order: () => { if ((reads += 1) === 2) made.change({ amount: 26900 }); return made.row(); } } });
    assert.equal((await late.pay()).body['error'], 'changed'); assert.equal(tap.count('create'), 0);
  });
  it('is called open, and is left alone, while a new try follows one that failed', async () => {
    const tap = new Puppet('tap'); const made = shop([tap]);
    await made.pay(); tap.set('tap-1', 'failed'); await made.status();
    let go = () => {}; tap.before = (operation) => (operation === 'create' ? new Promise<void>((done) => { go = done; }) : undefined);
    const second = made.pay(); while (tap.count('create') < 2) await pause(1);
    assert.equal((await made.status()).body['status'], 'open'); const asked = tap.count('retrieve');
    assert.equal((await made.pay()).body['error'], 'busy'); assert.ok(tap.count('retrieve') <= asked + 1);
    go(); assert.ok((await second).body['next']);
  });
  it('is not free again because a provider that just gave no answer says a moment later that it knows of nothing', async () => {
    const tap = new Puppet('tap'); const made = shop([tap]);
    tap.before = (operation) => { if (operation === 'create') lost(); };
    assert.equal((await made.pay()).body['status'], 'unresolved'); assert.ok(tap.count('findByReference') > 0);
    assert.equal((await made.status()).body['status'], 'unresolved');
  });
  it('is not written back by a look that began before it was taken off', () => {
    const asked = { method: 'card', at: '1', asking: ['tap'] };
    assert.deepEqual(merge({ attempts: [asked], status: 'open' }, { attempts: [], status: 'open' }).attempts, []);
    assert.deepEqual(merge({ attempts: [asked], status: 'open' }, { attempts: [{ method: 'card', at: '1', paymentId: 'a' }], status: 'open' }).attempts, [{ method: 'card', at: '1', paymentId: 'a' }]);
    assert.deepEqual(merge({ attempts: [asked], status: 'open' }, { attempts: [{ method: 'card', at: '1', provider: 'tap' }], status: 'unresolved' }).attempts, [{ method: 'card', at: '1', provider: 'tap' }]);
  });
});

describe('random stories', () => {
  it('end with the truth, whatever happened on the way, with nothing shared but the order', async (t) => {
    const quiet = console.error; console.error = () => {};
    const stories = Number(process.env['STORIES'] ?? 300); const clock = t.mock.method(Date, 'now');
    try {
      for (let seed = 1; seed <= stories; seed += 1) {
        let state = seed * 2654435761 % 2 ** 32;
        const random = () => { state = (state * 1664525 + 1013904223) % 2 ** 32; return state / 2 ** 32; };
        const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
        let now = 1_800_000_000_000; clock.mock.mockImplementation(() => now);
        const puppets = [new Puppet('tap', {}, random() < 0.5), new Puppet('tabby', { offersOnly: ['tabby'], paymentMethods: ['tabby'] })];
        const made = shop(puppets);
        const told: string[] = [];
        // A payment can only be made on a page that the customer was sent to.
        const reached = new Set<string>();
        for (let step = 0; step < 14; step += 1) {
          const what = pick(['pay', 'pay', 'status', 'webhook', 'customer', 'customer', 'back', 'trouble', 'calm', 'restart', 'later', 'both'] as const); told.push(what);
          const pay = async () => { const { body } = await made.pay(pick(['card', 'tabby'])); const url = body['next']?.url as string | undefined; if (url) reached.add(url.split('/').at(-1)!); };
          if (what === 'pay') await pay();
          if (what === 'both') await Promise.all([pay(), made.status(), pay()]);
          if (what === 'status') await made.status();
          if (what === 'back') await made.route()(new Request(`${SHOP}/api/checkout/return?order=1`));
          if (what === 'restart') made.restart();
          if (what === 'later') now += pick([1, 11, 60 * 25]) * 60_000;
          if (what === 'calm') for (const puppet of puppets) puppet.before = () => {};
          if (what === 'trouble') { const trouble = pick([away, lost]); pick(puppets).before = (operation) => { if (trouble === away ? random() < 0.7 : operation === 'create' || operation === 'capture') trouble(); }; }
          const [puppet, sale] = pick(puppets.flatMap((one) => [...one.sales.keys()].map((key) => [one, key] as const))) ?? [];
          if (puppet && what === 'customer' && reached.has(sale!) && puppet.sales.get(sale!)!.status === 'requires_action') puppet.set(sale!, pick(puppet.id === 'tabby' ? ['authorized', 'failed', 'expired'] as const : ['succeeded', 'failed', 'processing', 'expired'] as const));
          if (puppet && what === 'webhook') await made.webhook(puppet, sale!);
        }
        for (const puppet of puppets) puppet.before = () => {};
        now += 60 * 60_000; await made.route().settle('1'); await made.route().settle('1');

        const sales = puppets.flatMap((puppet) => [...puppet.sales.values()]);
        const taken = sales.filter(({ status }) => status === 'succeeded');
        const story = `story ${seed}: ${told.join(' ')} → ${made.row().status}; ${sales.map(({ id, status }) => `${id} ${status}`).join(', ')}`;
        const turns = made.saved.filter(({ status, before }) => status === 'paid' && before !== 'paid').length;
        assert.equal(turns, made.row().status === 'paid' ? 1 : 0, `${story}: it turned paid ${turns} times`);
        const known = new Set(made.row().attempts?.map(({ paymentId }) => paymentId));
        if (taken.some(({ id }) => known.has(`${id.split('-')[0]}:${id}`))) assert.equal(made.row().status, 'paid', `${story}: money was taken and the order does not know it`);
        else assert.notEqual(made.row().status, 'paid', `${story}: nothing was taken`);
        // Every payment that could be paid is one that the shop knows about, so nobody can pay without the shop finding out.
        for (const id of reached) assert.ok(known.has(`${id.split('-')[0]}:${id}`), `${story}: the shop lost ${id}`);
        assert.ok(!sales.some(({ status }) => status === 'authorized') || made.row().status !== 'paid', `${story}: money is still held besides what was taken`);
        if (taken.length > 1) assert.equal(made.saved.findLast(({ paidAgain }) => paidAgain)?.paidAgain?.length, taken.length - 1, `${story}: the shop was not told about the second one`);
      }
    } finally { console.error = quiet; }
  });
});

describe('the rules, one by one', () => {
  const price = { amount: 100, currency: 'SAR' };
  const paid = (id: string, status: Payment['status'], amount = 100) => ({ id, status, amount, currency: 'SAR', provider: 'tap' }) as Payment;
  it('money that was taken counts before money that is held, however old', () => {
    const { first, others } = winner([paid('held', 'authorized'), paid('taken', 'succeeded')], price);
    assert.deepEqual([first?.id, others.map(({ id }) => id)], ['taken', ['held']]);
  });
  it('held money is not paid until it is taken, unless the shop takes it later', () => {
    const found = { payments: [paid('held', 'authorized')], lost: false, waiting: false };
    assert.deepEqual([judge(found, price).status, judge(found, price, true).status], ['processing', 'paid']);
  });
  it('a try that somebody else lost meanwhile makes the order unresolved, and what is known better stays', () => {
    const mine = { attempts: [{ method: 'card', at: '1', paymentId: 'a' }], status: 'failed' as const };
    assert.equal(merge(mine, { attempts: [...mine.attempts, { method: 'card', at: '2' }], status: 'open' }).status, 'unresolved');
    const { attempts, status } = merge(mine, { attempts: [{ method: 'card', at: '1', paymentId: 'a', back: true }, { method: 'card', at: '2', paymentId: 'b' }], status: 'open' });
    assert.deepEqual([attempts.map(({ paymentId, back }) => [paymentId, back]), status], [[['a', true], ['b', undefined]], 'open']);
  });
  it('a page that has closed for good is not asked about again', async () => {
    const tap = new Puppet('tap'); const made = shop([tap]);
    await made.pay(); tap.set('tap-1', 'expired'); await made.status(); tap.calls.length = 0;
    await made.status(); assert.equal(tap.count('retrieve'), 0);
  });
  it('a shop that takes the money later gets it held, once', async () => {
    const tap = new Puppet('tap'); const made = shop([tap], { checkout: { capture: 'later' } });
    await made.pay(); tap.set('tap-1', 'authorized');
    assert.deepEqual([(await made.status()).body['status'], tap.count('capture'), tap.sales.get('tap-1')!.status], ['paid', 0, 'authorized']);
  });
  it('held money that cannot be taken right now is not called paid, and the webhook is asked for again', async () => {
    const tap = new Puppet('tap'); const made = shop([tap]);
    await made.pay(); tap.set('tap-1', 'authorized'); tap.before = (operation) => { if (operation === 'capture') away(); };
    assert.equal((await made.status()).body['status'], 'processing');
    assert.equal((await made.webhook(tap, 'tap-1', 'e1')).status, 500);
    tap.before = () => {};
    assert.equal((await made.webhook(tap, 'tap-1', 'e1')).status, 200, 'the same event, delivered again, is handled');
    assert.equal(made.row().status, 'paid');
  });
  it('a write that the shop refuses is made again on what is there by then', async () => {
    const tap = new Puppet('tap'); let refuse = true;
    const made = shop([tap], { checkout: { save: (_id, change, was) => {
      if (change.status === 'paid' && refuse) { refuse = false; made.change({ attempts: [...was.attempts!, { method: 'card', at: 'other', paymentId: 'tap:tap-9' }] }); return false; }
      made.change({ attempts: change.attempts, status: change.status }); return true;
    } } });
    await made.pay(); tap.set('tap-1', 'succeeded'); await made.status();
    assert.deepEqual([made.row().status, made.row().attempts!.map(({ paymentId }) => paymentId)], ['paid', ['tap:tap-1', 'tap:tap-9']]);
  });
});
