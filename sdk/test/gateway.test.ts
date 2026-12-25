import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { operations } from '../src/contract.ts';
import { Payments } from '../src/index.ts';
import { createGateway } from '../src/gateway/server.ts';
import { fakeFetch, signMockWebhook, type FakeReply } from '../src/testing/index.ts';

const apiKey = 'gateway-key-0123456789';
const secret = 'forwarding-secret-0123456789';

async function start(options: { forward?: FakeReply[]; payments?: Payments } = {}) {
  const forward = options.forward ? fakeFetch(...options.forward) : undefined;
  const server = createGateway({
    payments: options.payments ?? new Payments({ provider: 'mock', sleep: async () => {} }), apiKey, maxBodyBytes: 4096,
    ...(forward ? { webhookForward: { url: 'https://app.example/payments', secret }, fetch: forward } : {}),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = { authorization: `Bearer ${apiKey}` }) => {
    const response = await fetch(base + path, { method, headers: { ...headers, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) });
    return { status: response.status, body: (await response.json()) as any };
  };
  return { call, forward, close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }) };
}

describe('gateway', () => {
  let gateway: Awaited<ReturnType<typeof start>>;
  before(async () => { gateway = await start({ forward: [{ status: 204, text: '' }] }); });
  after(() => gateway.close());
  const request = { amount: 15000, currency: 'SAR', reference: 'order-1' };

  it('is the library over HTTP: create, retrieve, capture, refund, void', async () => {
    const { call } = gateway;
    const created = await call('POST', '/v1/payments', { ...request, capture: false });
    assert.equal(created.status, 201);
    assert.equal(created.body.raw, undefined);
    const path = `/v1/payments/${encodeURIComponent(created.body.id)}`;
    assert.equal((await call('GET', path)).body.status, 'authorized');
    const captured = await call('POST', `${path}/capture`, { amount: 10000 });
    assert.equal(captured.body.amount, 10000);
    const refund = await call('POST', `/v1/payments/${encodeURIComponent(captured.body.id)}/refunds`, { amount: 4000 });
    assert.deepEqual([refund.status, refund.body.amount], [201, 4000]);
    assert.equal((await call('POST', `${path}/void`)).body.status, 'voided');
  });
  it('honours the Idempotency-Key header', async () => {
    const send = (amount: number) => gateway.call('POST', '/v1/payments', { ...request, reference: 'idem', amount }, { authorization: `Bearer ${apiKey}`, 'idempotency-key': 'k1' });
    const { auditId, ...firstAnswer } = (await send(15000)).body;
    assert.deepEqual((await send(15000)).body, { ...firstAnswer, auditId, replayed: true });
    assert.deepEqual([(await send(100)).status, (await send(100)).body.error.code], [409, 'idempotency_conflict']);
  });
  it('turns away callers without the key, except for health and webhooks', async () => {
    for (const headers of [{}, { authorization: 'Bearer wrong' }, { authorization: apiKey }]) assert.equal((await gateway.call('GET', '/v1/providers', undefined, headers as Record<string, string>)).status, 401);
    assert.equal((await gateway.call('GET', '/health', undefined, {})).status, 200);
  });
  it('explains routing and lists providers without credentials', async () => {
    assert.deepEqual((await gateway.call('POST', '/v1/simulations', request)).body.route.candidates, ['mock']);
    assert.deepEqual((await gateway.call('GET', '/v1/providers?configured=true')).body.providers.map(({ id }: { id: string }) => id), ['mock']);
    assert.equal((await gateway.call('GET', '/v1/providers?configured=perhaps')).status, 400);
  });
  it('maps errors to statuses and marks ambiguous ones', async () => {
    const status = async (body: unknown) => { const answer = await gateway.call('POST', '/v1/payments', body); return [answer.status, answer.body.error.code, answer.body.error.outcome]; };
    assert.deepEqual(await status({ ...request, reference: 'm1', amount: 1.5 }), [400, 'invalid_request', 'not_processed']);
    assert.deepEqual(await status({ ...request, reference: 'm2', amount: 15091 }), [503, 'provider_unavailable', 'not_processed']);
    assert.deepEqual(await status({ ...request, reference: 'm3', amount: 15092 }), [504, 'ambiguous_outcome', 'unknown']);
    assert.deepEqual((await status('{bad')).slice(0, 2), [400, 'invalid_json']);
    assert.deepEqual((await status('[]')).slice(0, 2), [400, 'invalid_json']);
    assert.equal((await gateway.call('POST', '/v1/payments', { ...request, description: 'x'.repeat(5000) })).status, 413);
    assert.equal((await gateway.call('GET', '/v1/nothing')).status, 404);
    assert.equal((await gateway.call('GET', '/v1/payments/%ZZ')).status, 400);
  });
  it('verifies a webhook, forwards it signed, and refuses a forged one', async () => {
    const { body: payment } = await gateway.call('POST', '/v1/payments', { ...request, reference: 'hook-1' });
    const body = JSON.stringify({ id: 'evt-1', paymentId: payment.id });
    const answer = await gateway.call('POST', '/v1/webhooks/mock', body, signMockWebhook(body));
    assert.deepEqual(answer, { status: 200, body: { received: true, id: 'evt-1' } });
    const sent = gateway.forward!.calls.at(-1)!;
    const [, timestamp, signature] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(sent.headers['x-bridrail-signature']!)!;
    assert.equal(signature, createHmac('sha256', secret).update(`${timestamp}.${sent.body}`).digest('hex'));
    assert.deepEqual([sent.json.type, sent.json.payment.reference], ['payment.succeeded', 'hook-1']);
    const before = gateway.forward!.calls.length;
    assert.equal((await gateway.call('POST', '/v1/webhooks/mock', body, { 'x-mock-signature': '0' })).status, 401);
    assert.equal(gateway.forward!.calls.length, before);
  });
  it('asks the provider to deliver again when the event could not be passed on', async () => {
    for (const [forward, status] of [[[{ status: 500 }], 502], [[{ error: 'refused' }], 502], [undefined, 503]] as const) {
      const other = await start(forward ? { forward: [...forward] } : {});
      const { body: payment } = await other.call('POST', '/v1/payments', request);
      const body = JSON.stringify({ id: 'evt-1', paymentId: payment.id });
      assert.equal((await other.call('POST', '/v1/webhooks/mock', body, signMockWebhook(body))).status, status);
      await other.close();
    }
  });
  it('refuses to start with a weak key', () => {
    const payments = new Payments({ provider: 'mock' });
    assert.throws(() => createGateway({ payments, apiKey: '' }), { code: 'configuration_error' });
    assert.throws(() => createGateway({ payments, apiKey, webhookForward: { url: 'https://x', secret: 'short' } }), { code: 'configuration_error' });
  });
  it('serves every operation the OpenAPI document describes, and no other', () => {
    const spec = JSON.parse(readFileSync(new URL('../openapi.json', import.meta.url), 'utf8'));
    const described = Object.entries(spec.paths).flatMap(([path, methods]) => Object.keys(methods as object).map((method) => `${method.toUpperCase()} ${path}`)).sort();
    const served = Object.values(operations).map(({ http }) => `${http.method} ${http.path}`);
    assert.deepEqual(described, [...served, 'GET /health', 'GET /metrics', 'POST /mcp', 'POST /v1/webhooks/{provider}'].sort());
  });
});
