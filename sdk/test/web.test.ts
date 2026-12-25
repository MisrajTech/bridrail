import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import mock from '../src/connectors/mock.ts';
import { createMetrics, Payments, type WebhookEvent } from '../src/index.ts';
import { createGateway } from '../src/gateway/server.ts';
import { createGrantKey } from '../src/policy.ts';
import { signMockWebhook } from '../src/testing/index.ts';
import { webhookHandler, webhookRoute } from '../src/web.ts';

const setup = async () => {
  const payments = new Payments({ providers: { mock: {}, other: {} }, connectors: [{ ...mock, id: 'other' }] });
  const { id } = await payments.create({ provider: 'mock', amount: 15000, currency: 'SAR', reference: 'order-1' });
  const body = JSON.stringify({ id: 'evt-1', paymentId: id });
  return { payments, body, headers: signMockWebhook(body) };
};
const post = (body: string, headers: Record<string, string>, url = 'https://shop.example/webhooks/mock') => new Request(url, { method: 'POST', body, headers });

describe('webhook route', () => {
  it('runs the handler once for a genuine event', async (t) => {
    t.mock.method(console, 'error', () => {});
    const { payments, body, headers } = await setup();
    const seen: WebhookEvent[] = [];
    const route = webhookRoute(payments, (event) => void seen.push(event));
    const first = await route(post(body, headers));
    assert.deepEqual([first.status, await first.json()], [200, { received: true, duplicate: false }]);
    assert.deepEqual(await (await route(post(body, headers))).json(), { received: true, duplicate: true });
    assert.equal(seen.length, 1);
    assert.equal((await route(post(`${body} `, headers))).status, 401);
    assert.equal((await route(new Request('https://shop.example/webhooks/mock'))).status, 405);
    assert.equal((await webhookRoute(payments, () => {}, { maxBodyBytes: 10 })(post(body, headers))).status, 413);
    // Two providers and an address that names neither.
    assert.equal((await route(post(body, headers, 'https://shop.example/hook'))).status >= 400, true);
    assert.equal((await webhookRoute(payments, () => {}, { provider: 'mock' })(post(body, headers, 'https://shop.example/hook'))).status, 200);
  });
  it('asks for another delivery when the handler fails, and does not say why', async (t) => {
    const log = t.mock.method(console, 'error', () => {});
    const { payments, body, headers } = await setup();
    let broken = true;
    const route = webhookRoute(payments, () => { if (broken) throw new Error('password=hunter2'); });
    const failed = await route(post(body, headers));
    assert.deepEqual([failed.status, await failed.json()], [500, { error: 'handler_failed' }]);
    assert.equal(log.mock.callCount(), 1);
    broken = false;
    assert.equal((await route(post(body, headers))).status, 200);
  });
  it('works with Node requests, with a raw parser, and refuses a parsed body', async (t) => {
    t.mock.method(console, 'error', () => {});
    const { payments, body, headers } = await setup();
    const handler = webhookHandler(payments, () => {}, { maxBodyBytes: 500 });
    let before = async (_: any) => {};
    const server = createServer((request, response) => { void before(request).then(() => handler(request, response)); });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/webhooks/mock?x=1`;
    const send = async (content = body) => (await fetch(url, { method: 'POST', body: content, headers })).status;
    const read = async (request: any) => { const chunks = []; for await (const chunk of request) chunks.push(chunk); return Buffer.concat(chunks); };
    assert.equal(await send(), 200);
    assert.equal(await send(`${body} `), 401);
    assert.equal(await send('x'.repeat(501)), 413);
    before = async (request) => { request.body = await read(request); };
    assert.equal(await send(), 200);
    before = async (request) => { request.body = JSON.parse(String(await read(request))); };
    assert.equal(await send(), 500);
    await new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });
  });
});

describe('metrics', () => {
  it('counts provider calls and serves them to the operator only', async () => {
    const metrics = createMetrics();
    const payments = new Payments({ provider: 'mock', onTrace: metrics.onTrace, sleep: async () => {} });
    await payments.create({ amount: 15000, currency: 'SAR', reference: 'a' });
    await assert.rejects(payments.create({ amount: 15092, currency: 'SAR', reference: 'secret-reference' }));
    const text = metrics.text();
    assert.match(text, /provider_calls_total\{provider="mock",operation="create",result="ok"\} 1/);
    assert.match(text, /result="ambiguous_outcome"\} 1/);
    assert.match(text, /seconds_bucket\{provider="mock",operation="create",le="\+Inf"\} 2/);
    assert.ok(!text.includes('secret-reference'));
    const slow = createMetrics();
    for (const durationMs of [100, 700, 60_000]) slow.onTrace({ provider: 'p', operation: 'create', durationMs, ok: true, attempt: 1 });
    assert.deepEqual([...slow.text().matchAll(/le="([^"]+)"\} (\d)/g)].map(([, bound, count]) => `${bound}:${count}`), ['0.1:1', '0.25:1', '0.5:1', '1:2', '2.5:2', '5:2', '10:2', '30:2', '+Inf:3']);
    const key = 'operator-key-0123456789';
    const agent = createGrantKey();
    const gateway = createGateway({ payments, apiKey: key, metrics: metrics.text, policy: { grants: [{ id: 'agent', keyHash: agent.keyHash, allow: ['discover'] }] }, audit: { append: async () => {} } });
    await new Promise<void>((resolve) => gateway.listen(0, '127.0.0.1', resolve));
    const get = (headers: Record<string, string>) => fetch(`http://127.0.0.1:${(gateway.address() as AddressInfo).port}/metrics`, { headers });
    assert.equal((await get({})).status, 401);
    assert.equal((await get({ authorization: `Bearer ${agent.key}` })).status, 403);
    const answer = await get({ authorization: `Bearer ${key}` });
    assert.match(answer.headers.get('content-type')!, /^text\/plain/);
    assert.equal(await answer.text(), text);
    await new Promise((resolve) => { gateway.closeAllConnections(); gateway.close(resolve); });
  });
});
