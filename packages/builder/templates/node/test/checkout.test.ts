// The whole life of an order, offline. The practice provider “mock” takes no money and contacts nobody; the last two
// digits of an amount choose what it does: 01 declines, 92 never answers, and anything else is paid.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { signMockWebhook } from 'bridrail-fintech/testing';

const shop = 'https://shop.example';
Object.assign(process.env, {
  PAYMENT_PROVIDER: 'mock',
  PAYMENT_ENVIRONMENT: 'sandbox',
  PUBLIC_URL: shop,
  DATABASE_PATH: ':memory:',
  PAYMENT_STATE: mkdtempSync(join(tmpdir(), 'payments-')),
});
delete process.env.PAYMENT_SIMULATOR;
const { config } = await import('__LIB__/checkout.config.ts');
//@if card-hidden
config.hide = []; // The practice provider only has cards.
//@end
const orders = await import('__LIB__/orders.ts');
//@if next
const { checkout: made } = await import('__LIB__/checkout.ts');
const checkout = made();
//@else
const { checkout } = await import('__LIB__/checkout.ts');
//@end
const { refundOrder } = await import('__LIB__/refunds.ts');
const { shipPaidOrders } = await import('__LIB__/jobs.ts');
const { staff } = await import('__LIB__/staff.ts');
mock.method(console, 'error', () => {});

const newOrder = (amount = __AMOUNT__) =>
  orders.createOrder({
    amount,
    currency: '__TEST_CURRENCY__',
    items: [{ name: 'Test item', quantity: 1, unitAmount: amount, category: 'Other' }],
    customer: {
      firstName: 'Test',
      lastName: 'Customer',
      email: 'test@example.com',
      phone: '__PHONE__',
      registeredAt: '2025-01-01',
    },
    billing: { line1: 'Test Street 1', city: 'Test City', postalCode: '12211', country: '__TEST_COUNTRY__' },
  });
const ask = async (path: string) => (await (await checkout(new Request(`${shop}/api/checkout/${path}`))).json()) as any;
const post = async (path: string, body: object) => {
  const answer = await checkout(
    new Request(`${shop}/api/checkout/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: shop },
      body: JSON.stringify(body),
    }),
  );
  return { status: answer.status, body: (await answer.json()) as any };
};
const pay = (order: string, more = {}) => post('pay', { order, method: 'card', locale: 'en', ...more });
const comeBack = (order: string) => checkout(new Request(`${shop}/api/checkout/return?order=${order}`));
//@if address
/** The checkout asks for the address first, and nobody can pay without one. */
const giveAddress = (order: string) =>
  post('address', {
    order,
    details: {
      firstName: 'Noura',
      lastName: 'Example',
      phone: '__LOCAL_PHONE__',
      email: 'noura@example.com',
      line1: 'Test Street 1',
      city: 'Test City',
      postalCode: '12211',
    },
  });
const ready = async (amount?: number) => {
  const id = newOrder(amount);
  assert.equal((await giveAddress(id)).status, 200);
  return id;
};
//@else
const ready = async (amount?: number) => newOrder(amount);
//@end
async function shipped(): Promise<string[]> {
  const sent: string[] = [];
  await shipPaidOrders(async (id) => void sent.push(id));
  return sent;
}

test('pay, come back, and ship once', async () => {
  const id = await ready();
  const session = await ask(`session?order=${id}`);
  assert.equal(session.status, 'open');
  assert.equal(session.order.amount, __AMOUNT__);
  const { body } = await pay(id, { amount: __AMOUNT__ });
  assert.equal(body.next.type, 'redirect');
  const back = await comeBack(id);
  assert.equal(back.status, 303);
  assert.equal(back.headers.get('location'), `${shop}/orders/${id}`);
  assert.equal(orders.findOrder(id)?.status, 'paid');
  assert.equal(orders.findOrder(id)?.captured, __AMOUNT__);
  // The warehouse is down once: the order stays on the list. Then it is shipped, and only once.
  await shipPaidOrders(async () => Promise.reject(new Error('warehouse down')));
  assert.deepEqual(await shipped(), [id]);
  assert.deepEqual(await shipped(), []);
  // A paid order cannot be paid again.
  assert.deepEqual((await pay(id)).body, { status: 'paid' });
});

test('the amount comes from the order, not from the browser', async () => {
  const id = await ready();
  assert.equal((await pay(id, { amount: 1 })).status, 409);
  assert.deepEqual(orders.findOrder(id)?.attempts, []);
});

test('pay pressed twice at the same moment makes one payment', async () => {
  const id = await ready();
  await Promise.all([pay(id), pay(id), pay(id)]);
  assert.equal(orders.findOrder(id)?.attempts.length, 1);
});

test('a lost answer: nobody may pay again, nothing is shipped, and a person hears of it', async () => {
  const id = await ready(__LOST__);
  assert.deepEqual((await pay(id)).body, { status: 'unresolved' });
  assert.deepEqual((await pay(id)).body, { status: 'unresolved' });
  assert.equal(orders.findOrder(id)?.attempts.length, 1);
  assert.deepEqual(await shipped(), []);
  assert.equal(orders.listReviews().filter(({ orderId }) => orderId === id).length, 1);
});

test('a declined card can be tried again, as a payment of its own', async () => {
  const id = await ready(__DECLINED__);
  await pay(id);
  await comeBack(id);
  assert.equal(orders.findOrder(id)?.status, 'failed');
  assert.equal((await pay(id)).body.status, 'open');
});

test('webhooks: a forged one is refused, and a genuine one settles the order once', async () => {
  const id = await ready();
  await pay(id);
  const body = JSON.stringify({ id: `event-${id}`, paymentId: orders.findOrder(id)?.attempts[0]?.paymentId });
  const deliver = async (headers: Record<string, string>) =>
    (await checkout(new Request(`${shop}/api/checkout/webhook/mock`, { method: 'POST', headers, body }))).status;
  assert.equal(await deliver({ 'x-mock-signature': '0'.repeat(64) }), 401);
  assert.equal(orders.findOrder(id)?.status, 'open');
  assert.equal(await deliver(signMockWebhook(body)), 200);
  assert.equal(await deliver(signMockWebhook(body)), 200);
  assert.equal(orders.findOrder(id)?.status, 'paid');
  assert.deepEqual(await shipped(), [id]);
});

test('refunds: each number is sent once, and never more than was taken', async () => {
  const id = await ready();
  await assert.rejects(refundOrder(id, 1), /Only a paid order/);
  await pay(id);
  await comeBack(id);
  assert.deepEqual(await refundOrder(id, 1, 1000), { number: 1, amount: 1000, status: 'succeeded' });
  assert.equal((await refundOrder(id, 1, 1000)).status, 'succeeded');
  assert.equal(orders.findOrder(id)?.refunded, 1000);
  await assert.rejects(refundOrder(id, 2, __AMOUNT__), /is left/);
  await refundOrder(id, 2);
  assert.equal(orders.findOrder(id)?.status, 'refunded');
  assert.deepEqual(await shipped(), [], 'a refunded order is not shipped');
  assert.deepEqual((await pay(id)).body, { status: 'refunded' });
});

test('the staff pages are closed until isStaff lets somebody in', async () => {
  const request = () => new Request(`${shop}/api/staff/orders?filter=paid&period=today`);
  assert.equal((await staff(request())).status, 403);
  const { orders: rows } = (await (await staff(request(), async () => true)).json()) as any;
  assert.ok(rows.length >= 1);
  assert.ok(rows.every((row: any) => row.status === 'paid' && !JSON.stringify(row).includes('example.com')));
});
//@if delivery

test('another delivery changes the amount, until a payment was started', async () => {
  const id = await ready();
  await post('delivery', { order: id, option: 'express' });
  const amount = orders.findOrder(id)?.amount;
  assert.equal(amount, __AMOUNT__ + __EXPRESS_AMOUNT__);
  await pay(id);
  await post('delivery', { order: id, option: 'standard' });
  assert.equal(orders.findOrder(id)?.amount, amount);
});
//@end
