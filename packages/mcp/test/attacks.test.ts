// The generated files, attacked the way a careful tester did on 2026-12-24. Each of these lost money or goods before.
// A practice Moyasar stands in for the provider: a customer pays by pressing its button, and the process can be restarted.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { PaymentError, Payments } from 'bridrail-fintech';
import { startSimulator, type Simulator } from 'bridrail-fintech/testing';
import { ok } from './helpers.ts';

const root = join(import.meta.dirname, '..');
const workspace = mkdtempSync(join(root, '.generated-'));
symlinkSync(join(root, 'node_modules'), join(workspace, 'node_modules'));
writeFileSync(join(workspace, 'package.json'), '{"type":"module"}');

let practice: Simulator;
before(async () => { practice = await startSimulator(); });
after(async () => { await practice.close(); rmSync(workspace, { recursive: true, force: true }); });
let creates = 0;
let clock = Date.now();
beforeEach((t: any) => { creates = 0; t.mock?.method(console, 'error', () => {}); });

/** The files of a task, with a `payments` that can be restarted: the memory of the SDK is gone, the orders stay. */
let count = 0;
async function shop(task: string, provider = 'moyasar', providers = ['moyasar']) {
  const { files } = await ok('generate_integration', { task, providers });
  const directory = mkdtempSync(join(workspace, `case-${count += 1}-`));
  for (const { path, content } of files) writeFileSync(join(directory, path), content);
  const fresh = () => new Payments({
    provider, ...(provider === 'mock' ? {} : { credentials: { secretKey: 'made-up' } }), now: () => clock,
    fetch: (async (url: string, init?: RequestInit) => { if (init?.method === 'POST' && /\/(?:invoices|charges)$/.test(url)) creates += 1; return practice.fetch(url, init); }) as typeof fetch,
  });
  const state = { current: fresh() };
  (globalThis as any)[`payments${count}`] = state;
  writeFileSync(join(directory, 'payments.mjs'), `const state = globalThis.payments${count};\nexport const payments = new Proxy({}, { get: (_, name) => { const value = state.current[name]; return typeof value === 'function' ? value.bind(state.current) : value; } });\n`);
  const load = (name: string) => import(pathToFileURL(join(directory, `${name}.mjs`)).href) as Promise<any>;
  const names = files.map(({ path }: { path: string }) => path.replace('.mjs', ''));
  const parts: Record<string, any> = Object.assign({}, ...await Promise.all(names.filter((name: string) => ['orders', 'shop', 'ship', 'refund', 'reserve'].includes(name)).map(load)));
  const sent: string[] = [];
  return { ...parts, state, restart: () => { state.current = fresh(); }, sent, shipNow: () => parts['shipPaidOrders'](async (reference: string) => void sent.push(reference)), order: () => parts['findOrder']('order_123') } as Record<string, any>;
}
const press = (url: string, what = 'paid') => fetch(url, { method: 'POST', body: new URLSearchParams({ do: what }), redirect: 'manual' });

test('H1: paying again after a restart and a day leads to the same page and makes no second payment', async () => {
  const s = await shop('accept-payment');
  const first = await s['startPayment']('order_123');
  s['restart']();
  clock += 25 * 3600_000;
  const second = await s['startPayment']('order_123');
  assert.equal(second.nextAction.url, first.nextAction.url);
  assert.equal(creates, 1);
  await press(first.nextAction.url);
  assert.deepEqual(await s['startPayment']('order_123'), { status: 'paid' }, 'paid while nobody told the shop');
  await s['shipNow']();
  await s['shipNow']();
  assert.deepEqual(s['sent'], ['order_123']);
});

test('H1: two servers that start at once make one payment', async () => {
  const s = await shop('accept-payment');
  const answers = await Promise.all([s['startPayment']('order_123'), s['startPayment']('order_123'), s['startPayment']('order_123')]);
  assert.equal(creates, 1);
  assert.deepEqual(answers.map(({ status }: any) => status).sort(), ['open', 'processing', 'processing']);
});

test('H1: a process that died while it started a payment ends as unresolved, not as a second payment', async () => {
  const s = await shop('accept-payment');
  assert.equal(await s['claimAttempt']('order_123'), true); // and then it died
  assert.deepEqual(await s['startPayment']('order_123'), { status: 'processing' });
  await s['addOrder']({ ...await s['order'](), startedAt: Date.now() - 6 * 60_000 });
  assert.deepEqual(await s['startPayment']('order_123'), { status: 'unresolved' });
  assert.equal(creates, 0);
  assert.equal((await s['listForPeople']()).length, 1);
});

test('H1: a second payment for a paid order goes to a person, once, and ships nothing', async () => {
  const s = await shop('accept-payment');
  const { nextAction } = await s['startPayment']('order_123');
  const { paymentId } = await s['order']();
  const other = await s['state'].current.create({ amount: 15000, currency: 'SAR', reference: 'order_123', returnUrl: 'https://shop.example/r', idempotencyKey: 'made by an old server' });
  for (const url of [nextAction.url, other.nextAction.url]) await press(url);
  for (const id of [paymentId, other.id, other.id, paymentId]) await s['settle'](await s['state'].current.retrieve(id));
  assert.deepEqual((await s['listForPeople']()).map(({ paymentId: id, reason }: any) => [id, /second payment/.test(reason)]), [[other.id, true]]);
  await s['shipNow']();
  assert.deepEqual([s['sent'], (await s['order']()).status], [['order_123'], 'paid']);
});

test('H2: if the warehouse is down, the order stays on the list and is shipped later, once', async () => {
  const s = await shop('accept-payment');
  await press((await s['startPayment']('order_123')).nextAction.url);
  assert.equal(await s['checkPayment']('order_123'), 'paid');
  await s['shipPaidOrders'](async () => { throw new Error('warehouse down'); });
  assert.equal((await s['ordersToShip']()).length, 1);
  await s['shipNow']();
  await s['shipNow']();
  assert.deepEqual(s['sent'], ['order_123']);
});

test('H2: the same in the checkout, whose save must not ship', async () => {
  const s = await shop('checkout-ui', 'mock', ['mock']);
  const { checkout } = await import(pathToFileURL(join(workspace, (await import('node:fs')).readdirSync(workspace).find((name) => name.startsWith(`case-${count}-`))!, 'checkout.mjs')).href) as any;
  await checkout(new Request('http://localhost:3000/api/checkout/pay', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ order: 'order_123', method: 'card', locale: 'ar' }) }));
  await checkout(new Request('http://localhost:3000/api/checkout/return?order=order_123'));
  assert.equal((await s['order']()).status, 'paid');
  await s['shipPaidOrders'](async () => { throw new Error('warehouse down'); });
  await checkout.settle('order_123');
  await s['shipNow']();
  await s['shipNow']();
  assert.deepEqual(s['sent'], ['order_123']);
});

test('H3: after a partial capture the order is paid, and no more than that can go back', async () => {
  const s = await shop('authorize-capture', 'mock', ['mock']);
  assert.equal((await s['startPayment']('order_123')).nextAction.type, 'redirect');
  assert.equal(await s['checkPayment']('order_123'), 'reserved');
  await assert.rejects(s['takeReserved']('order_123', 15001), /no more than was reserved/);
  assert.equal(await s['takeReserved']('order_123', 9000), 'paid');
  await assert.rejects(s['takeReserved']('order_123', 6000), /it is paid/);
  assert.equal((await s['order']()).capturedAmount, 9000);
  assert.deepEqual(await s['claimRefund']('order_123', 1, 4000, true).then(({ known }: any) => known), false);
  await assert.rejects(s['claimRefund']('order_123', 2, 9000, true), /5000 of what was taken is left/);
  assert.deepEqual((await s['claimRefund']('order_123', 3, undefined, true)).refund.amount, 5000);
  assert.equal((await s['order']()).status, 'refunded');
  assert.deepEqual(await s['listForPeople'](), []);
});

test('H3: reserving and taking with a lost answer ends as unresolved, and a refusal gives the money back to the shop', async (t) => {
  const s = await shop('authorize-capture', 'mock', ['mock']);
  await s['addOrder']({ reference: 'lost', amount: 15092, currency: 'SAR', status: 'open', attempt: 1 });
  assert.deepEqual(await s['startPayment']('lost'), { status: 'unresolved' });
  await s['startPayment']('order_123');
  await s['checkPayment']('order_123');
  let problem = new PaymentError('provider_unavailable', 'down');
  const capture = t.mock.method(s['state'].current, 'capture', async () => { throw problem; });
  await assert.rejects(s['takeReserved']('order_123'), /down/);
  assert.equal((await s['order']()).status, 'reserved');
  problem = new PaymentError('ambiguous_outcome', 'lost');
  assert.equal(await s['takeReserved']('order_123'), 'unresolved');
  await assert.rejects(s['takeReserved']('order_123'), /it is unresolved/);
  await assert.rejects(s['release']('order_123'), /it is unresolved/);
  assert.equal(capture.mock.callCount(), 2);
  assert.equal((await s['listForPeople']()).length, 2);
});

test('a reservation can be released, once', async () => {
  const s = await shop('authorize-capture', 'mock', ['mock']);
  await s['startPayment']('order_123');
  await s['checkPayment']('order_123');
  const both = await Promise.allSettled([s['release']('order_123'), s['takeReserved']('order_123')]);
  assert.deepEqual(both.map(({ status }) => status).sort(), ['fulfilled', 'rejected']);
  assert.equal((await s['order']()).status, 'released');
  assert.deepEqual(await s['startPayment']('order_123'), { status: 'released' });
});

test('H4: a slow look at an old payment does not erase a newer one', async (t) => {
  const s = await shop('accept-payment');
  const first = await s['startPayment']('order_123');
  await press(first.nextAction.url, 'declined');
  // Declined on the page leaves it open at this provider, so let the look say that the try is over.
  const real = Payments.prototype.retrieve;
  let looks = 0;
  t.mock.method(Payments.prototype, 'retrieve', async function (this: Payments, id: string) {
    const payment = { ...await real.call(this, id), status: 'failed' };
    looks += 1;
    if (looks === 2) await new Promise((done) => { setTimeout(done, 150); });
    return payment;
  });
  const [one, two] = [s['checkPayment']('order_123'), s['checkPayment']('order_123')];
  await one;
  await s['startPayment']('order_123');
  const newer = (await s['order']()).paymentId;
  await two;
  const order = await s['order']();
  assert.deepEqual([order.paymentId, order.attempt, order.earlier.length], [newer, 2, 1]);
  assert.equal(creates, 2);
});

test('H4: two refunds at once are both on the order, whichever answers first', async (t) => {
  const s = await shop('refund', 'mock', ['mock']);
  const { id } = await s['state'].current.create({ amount: 15000, currency: 'SAR', reference: 'order_123' });
  await s['markPaid']('order_123', [id], 15000);
  const real = Payments.prototype.refund;
  let sent = 0;
  t.mock.method(Payments.prototype, 'refund', async function (this: Payments, input: any) {
    const mine = sent += 1;
    const refund = await real.call(this, input);
    if (mine === 1) await new Promise((done) => { setTimeout(done, 100); });
    return refund;
  });
  const tries = await Promise.allSettled([s['refundOrder']('order_123', { number: 1, amount: 5000 }), s['refundOrder']('order_123', { number: 2, amount: 9000 }), s['refundOrder']('order_123', { number: 3, amount: 2000 })]);
  assert.deepEqual(tries.map(({ status }) => status), ['fulfilled', 'fulfilled', 'rejected'], 'the third is more than is left');
  const { refunds, status } = await s['order']();
  assert.deepEqual([refunds, status], [[{ number: 1, amount: 5000, status: 'succeeded' }, { number: 2, amount: 9000, status: 'succeeded' }], 'paid']);
  assert.equal((await s['refundOrder']('order_123', { number: 4 })).amount, 1000);
  assert.equal((await s['order']()).status, 'refunded');
  assert.equal(await s['markPaid']('order_123', [id], 15000), false);
  s['restart']();
  assert.equal((await s['refundOrder']('order_123', { number: 1, amount: 5000 })).status, 'succeeded');
  assert.equal(sent, 3, 'a repeat after a restart sends nothing');
});

test('refund: a lost answer counts as sent, a refusal does not, and full-only providers get no part', async (t) => {
  const s = await shop('refund', 'mock', ['mock', 'thawani']);
  await s['markPaid']('order_123', ['mock:x'], 15000);
  let problem = new PaymentError('provider_unavailable', 'down');
  const sent = t.mock.method(Payments.prototype, 'refund', async () => { throw problem; });
  await assert.rejects(s['refundOrder']('order_123', { number: 1 }), /down/);
  assert.equal((await s['order']()).status, 'paid');
  problem = new PaymentError('ambiguous_outcome', 'lost');
  for (let i = 0; i < 2; i += 1) assert.deepEqual(await s['refundOrder']('order_123', { number: 2 }), { status: 'unknown', amount: 15000 });
  assert.equal(sent.mock.callCount(), 2);
  await assert.rejects(s['refundOrder']('order_123', { number: 3 }), /0 of what was taken is left/);
});

test('H5: another amount than the order makes it unresolved, tells a person, and lets nobody pay again', async () => {
  for (const amount of [100, 20000]) {
    const s = await shop('webhooks');
    const wrong = await s['state'].current.create({ amount, currency: 'SAR', reference: 'order_123', returnUrl: 'https://shop.example/r' });
    await press(wrong.nextAction.url);
    const payment = await s['state'].current.retrieve(wrong.id);
    await s['onEvent']({ type: 'payment.succeeded', payment }); // no error, so the provider hears 200
    await s['onEvent']({ type: 'payment.succeeded', payment });
    assert.equal((await s['order']()).status, 'unresolved');
    assert.equal((await s['listForPeople']()).length, 1);
    await s['shipNow']();
    assert.deepEqual(s['sent'], []);
  }
});

test('M1: only an open or unresolved order becomes paid', async () => {
  for (const status of ['shipped', 'canceled', 'refunded']) {
    const s = await shop('accept-payment');
    const { nextAction } = await s['startPayment']('order_123');
    const { paymentId } = await s['order']();
    await press(nextAction.url);
    await s['addOrder']({ ...await s['order'](), status, ...(status === 'canceled' ? {} : { paidWith: [paymentId] }) });
    await s['settle'](await s['state'].current.retrieve(paymentId));
    await s['shipNow']();
    assert.deepEqual([(await s['order']()).status, s['sent']], [status, []]);
    assert.equal((await s['listForPeople']()).length, status === 'canceled' ? 1 : 0, status);
  }
});

test('buy now, pay later: money is taken once, and not for an order that is paid already', async (t) => {
  const s = await shop('accept-payment', 'mock', ['tabby']);
  const make = (key: string) => s['state'].current.create({ amount: 15000, currency: 'SAR', reference: 'order_123', capture: false, idempotencyKey: key, description: key });
  const [one, two] = [await make('one'), await s['state'].current.create({ amount: 15000, currency: 'SAR', reference: 'order_123', capture: false, idempotencyKey: 'two' })];
  const capture = t.mock.method(s['state'].current, 'capture');
  await s['settle'](await s['state'].current.retrieve(one.id));
  assert.equal((await s['order']()).status, 'paid');
  await s['settle']({ ...await s['state'].current.retrieve(two.id), id: 'mock:other', transactionId: undefined });
  assert.equal(capture.mock.callCount(), 1);
  assert.match((await s['listForPeople']())[0].reason, /Release it/);
});

test('a lost answer ends as unresolved, and after a refusal the customer can try again', async () => {
  const s = await shop('accept-payment', 'mock', ['mock']);
  await s['addOrder']({ reference: 'lost', amount: 15092, currency: 'SAR', status: 'open', attempt: 1 });
  for (let i = 0; i < 2; i += 1) assert.deepEqual(await s['startPayment']('lost'), { status: 'unresolved' });
  await s['addOrder']({ reference: 'away', amount: 15091, currency: 'SAR', status: 'open', attempt: 1 });
  await assert.rejects(s['startPayment']('away'), { code: 'provider_unavailable' });
  assert.equal((await s['findOrder']('away')).status, 'open');
  await s['addOrder']({ reference: 'declined', amount: 15001, currency: 'SAR', status: 'open', attempt: 1 });
  await s['startPayment']('declined');
  assert.equal(await s['checkPayment']('declined'), 'open');
  assert.equal((await s['findOrder']('declined')).attempt, 2);
  assert.ok((await s['startPayment']('declined')).nextAction);
});
