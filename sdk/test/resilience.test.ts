// What happens when a process, a provider or a neighbour misbehaves.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createGateway } from '../src/gateway/server.ts';
import { Engine } from '../src/engine.ts';
import { PaymentError } from '../src/errors.ts';
import { MemoryIdempotencyStore, runOnce } from '../src/idempotency.ts';
import { Payments } from '../src/index.ts';
import { createGrantKey, OPERATOR, type Grant } from '../src/policy.ts';
import { FileState } from '../src/state.ts';

const code = (error: unknown) => (error as PaymentError).code;
const outcome = (work: Promise<unknown>) => work.then(() => 'done', code);

describe('a process that died', () => {
  it('leaves its key unknown and not busy, and what is unknown outlives the day', async () => {
    let now = 0; const store = new MemoryIdempotencyStore({ now: () => now });
    const again = (at: number) => { now = at; return outcome(runOnce(store, 'k', 'same', 86_400_000, async () => 'second', () => now)); };
    void runOnce(store, 'k', 'same', 86_400_000, () => new Promise(() => {}), () => now); await null;
    assert.equal(await again(60_000), 'idempotency_in_progress');
    assert.equal(await again(6 * 60_000), 'ambiguous_outcome');
    assert.equal(await again(3 * 86_400_000), 'ambiguous_outcome', 'three days later it still must not be charged by itself');
  });
  it('does not keep the state locked: its lock is removed, and one of a living process is not', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'fr-lock-'));
    const states = Array.from({ length: 4 }, () => new FileState(directory));
    const { pid } = spawnSync(process.execPath, ['-e', '']);
    writeFileSync(join(directory, 'lock'), `${pid} ${hostname()}`);
    const claims = await Promise.all(states.map((state) => state.claim('k', { state: 'in_progress', fingerprint: 'x' }, 1000)));
    assert.equal(claims.filter((had) => had === undefined).length, 1, 'all four found it at once, and still only one has the key');
    writeFileSync(join(directory, 'lock'), `${pid} another-machine`);
    assert.equal(await outcome(states[0]!.put('k', { state: 'completed', fingerprint: 'x' }, 1000)), 'configuration_error');
  });
});

describe('a provider that hangs', () => {
  it('is not asked again and again while a customer waits', async () => {
    let now = 0; let asked = 0;
    const payments = new Payments({ provider: 'tap', credentials: { secretKey: 'sk_test_x' }, timeoutMs: 20_000, now: () => now, sleep: async (ms) => { now += ms; }, fetch: async () => { asked += 1; now += 20_000; throw Object.assign(new Error('timeout'), { name: 'TimeoutError' }); } });
    assert.equal(await outcome(payments.create({ amount: 100, currency: 'SAR', reference: 'r', returnUrl: 'https://shop.example', customer: { firstName: 'N', phone: '+966501234567' } })), 'ambiguous_outcome');
    assert.ok(now <= 45_000, `the customer waited ${now / 1000} s for ${asked} requests`);
  });
  it('is still tried again after a quick failure', async () => {
    let asked = 0;
    const payments = new Payments({ provider: 'tap', credentials: { secretKey: 'sk_test_x' }, sleep: async () => {}, fetch: async () => { asked += 1; if (asked < 3) throw Object.assign(new Error('x'), { code: 'ECONNREFUSED' }); return Response.json({ id: 'chg_1', status: 'INITIATED', amount: 1, currency: 'SAR', transaction: { url: 'https://pay.example' } }); } });
    assert.equal((await payments.create({ amount: 100, currency: 'SAR', reference: 'r', returnUrl: 'https://shop.example', customer: { firstName: 'N', phone: '+966501234567' } })).status, 'requires_action');
  });
});

describe('neighbours in one gateway', () => {
  const grant = (id: string): Grant => ({ id, allow: ['discover', 'create_payment'], limits: { SAR: { perTransaction: 1e6, perDay: 1e7, countPerDay: 1000 } } });
  const payments = () => new Payments({ provider: 'mock' });
  const audit = { append: async () => {} };
  it('cannot see or block each other\'s payments through a key, and one invoice is still paid once', async () => {
    const [a, b] = [grant('a'), grant('b')];
    const engine = new Engine({ payments: payments(), policy: { grants: [a, b] }, audit });
    const pay = (who: Grant, reference: string, idempotencyKey?: string) => engine.call('create_payment', { amount: 100, currency: 'SAR', reference, ...(idempotencyKey ? { idempotencyKey } : {}) }, who);
    await pay(a, 'A-1', 'key-1');
    assert.equal(await outcome(pay(b, 'B-1', 'key-1')), 'done', 'the same key of somebody else is another key');
    assert.equal((await pay(a, 'A-1', 'key-1'))['replayed'], true);
    await pay(a, 'INV-9'); assert.equal((await pay(b, 'INV-9'))['replayed'], true, 'without a key the invoice itself is the key');
    assert.equal((await pay(OPERATOR, 'O-1', 'key-1'))['replayed'], undefined);
  });
  it('cannot use it up: callers and guessers are counted, your own backend is not', async () => {
    const { key, keyHash } = createGrantKey();
    const server = createGateway({ payments: payments(), apiKey: 'backend-key-0123456789', policy: { grants: [{ ...grant('a'), keyHash }] }, audit, requestsPerMinute: 30 });
    await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
    const { port } = server.address() as AddressInfo;
    const tries = async (token: string, times: number) => { const seen: number[] = []; for (let at = 0; at < times; at += 1) seen.push((await fetch(`http://127.0.0.1:${port}/v1/providers`, { headers: { authorization: `Bearer ${token}` } })).status); return seen; };
    // The minute may turn over once while this runs.
    assert.ok((await tries('wrong', 12)).includes(429)); assert.ok((await tries(key, 70)).includes(429)); assert.ok((await tries('backend-key-0123456789', 70)).every((status) => status === 200));
    server.close(); server.closeAllConnections();
  });
});
