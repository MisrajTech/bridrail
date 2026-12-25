// The server itself, over HTTP: above all, that webhooks still arrive byte for byte.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
//@if express || fastify || http || nest
import type { AddressInfo } from 'node:net';
//@end
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { signMockWebhook } from 'bridrail-fintech/testing';

Object.assign(process.env, {
  PAYMENT_PROVIDER: 'mock',
  PAYMENT_ENVIRONMENT: 'sandbox',
  PUBLIC_URL: 'http://localhost:3000',
  DATABASE_PATH: ':memory:',
  PAYMENT_STATE: mkdtempSync(join(tmpdir(), 'payments-')),
});
//@if card-hidden
(await import('../src/checkout.config.ts')).config.hide = []; // The practice provider only has cards.
//@end
const { createOrder, findOrder } = await import('../src/orders.ts');
mock.method(console, 'error', () => {});

//@if express
const { app } = await import('../src/server.ts');
const running = app.listen(0, '127.0.0.1');
await new Promise((done) => running.once('listening', done));
const base = `http://127.0.0.1:${(running.address() as AddressInfo).port}`;
const close = () => running.close();
//@end
//@if fastify
const { app } = await import('../src/server.ts');
await app.listen({ port: 0, host: '127.0.0.1' });
const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
const close = () => app.close();
//@end
//@if http
const { server } = await import('../src/server.ts');
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const close = () => server.close();
//@end
//@if nest
await import('reflect-metadata');
const { NestFactory } = await import('@nestjs/core');
const { AppModule } = await import('../src/app.module.ts');
const app = await NestFactory.create(AppModule, { bodyParser: false, logger: false });
await app.listen(0, '127.0.0.1');
const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
const close = () => app.close();
//@end
//@if hono
const { app } = await import('../src/server.ts');
const base = 'http://localhost:3000';
const fetch = async (address: string, init?: RequestInit) => app.request(address, init);
const close = () => {};
//@end

test('pay over HTTP, and settle by webhook', async () => {
  const id = createOrder({
    amount: __AMOUNT__,
    currency: '__TEST_CURRENCY__',
    customer: { firstName: 'Test', phone: '__PHONE__' },
    billing: { line1: 'Test Street 1', city: 'Test City', country: '__TEST_COUNTRY__' },
    shipping: { line1: 'Test Street 1', city: 'Test City', country: '__TEST_COUNTRY__' },
  });
  const paid = await fetch(`${base}/api/checkout/pay`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ order: id, method: 'card', locale: 'en' }),
  });
  assert.equal(((await paid.json()) as any).next.type, 'redirect');
  // Two spaces that a JSON parser would not give back.
  const body = `{"id":"event-1",  "paymentId":"${findOrder(id)?.attempts[0]?.paymentId}"}`;
  const deliver = async (headers: Record<string, string>) =>
    (
      await fetch(`${base}/api/checkout/webhook/mock`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body,
      })
    ).status;
  assert.equal(await deliver({ 'x-mock-signature': '0'.repeat(64) }), 401);
  assert.equal(await deliver(signMockWebhook(body)), 200);
  assert.equal(findOrder(id)?.status, 'paid');
  assert.equal((await fetch(`${base}/api/staff/orders`)).status, 403);
  //@if pages
  assert.equal((await fetch(`${base}/..%2f..%2fpackage.json`)).status, 404);
  //@end
  await close();
});
