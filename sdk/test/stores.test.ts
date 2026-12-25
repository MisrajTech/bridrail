// Every store that Bridrail has, through the same tests. Memory, files and a pretended Redis always run. The real ones:
//   npm install --no-save --prefix <directory> pg redis
//   DATABASE_URL=postgres://… REDIS_URL=redis://… TOOLS=<directory> node --test test/stores.test.ts
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import mock from '../src/connectors/mock.ts';
import { PaymentError } from '../src/errors.ts';
import { MemoryIdempotencyStore, runOnce, type IdempotencyRecord, type StateStore } from '../src/idempotency.ts';
import { Payments, isPaid, type Connector } from '../src/index.ts';
import { FileStore, PostgresState, postgresSchema, redisStore, type PostgresPool, type RedisClient } from '../src/store.ts';

const tools = <T>(name: string) => createRequire(join(process.env['TOOLS'] ?? '.', 'package.json'))(name) as T;
const pause = (ms: number) => new Promise((done) => { setTimeout(done, ms); });

/** `servers` gives that many stores that share what they hold, as several servers do. */
function behaves(servers: (count: number) => StateStore[]): void {
  it('gives a key to exactly one of many who ask at once, and again once it expired', async () => {
    const stores = servers(5);
    for (let round = 0; round < 10; round += 1) {
      const asked = await Promise.all(Array.from({ length: 25 }, (_, at) => stores[at % 5]!.claim(`k${round}`, { state: 'in_progress', fingerprint: String(at) }, 60_000)));
      const winners = asked.flatMap((had, at) => (had === undefined ? [String(at)] : []));
      assert.equal(winners.length, 1);
      assert.ok(asked.every((had) => had === undefined || had.fingerprint === winners[0]));
    }
    await stores[0]!.claim('short', { state: 'completed', fingerprint: 'a' }, 20);
    await pause(60);
    assert.equal(await stores[1]!.claim('short', { state: 'in_progress', fingerprint: 'b' }, 1000), undefined);
    await stores[0]!.delete('short');
    assert.equal(await stores[1]!.claim('short', { state: 'in_progress', fingerprint: 'c' }, 1000), undefined);
  });
  it('runs work once for many callers, and gives the others its result', async () => {
    let ran = 0;
    const answers = await Promise.allSettled(servers(20).map((store) => runOnce(store, 'pay', 'same', 60_000, async () => { ran += 1; await pause(20); return { id: 'p1' }; })));
    assert.equal(ran, 1);
    assert.ok(answers.every((answer) => answer.status === 'fulfilled' || (answer.reason as PaymentError).code === 'idempotency_in_progress'));
    assert.deepEqual(await runOnce(servers(1)[0]!, 'pay', 'same', 60_000, async () => ({ id: 'p2' })), { result: { id: 'p1' }, repeated: true });
  });
  it('changes a value in one step, and writes nothing when the change is refused', async () => {
    const stores = servers(4);
    const spend = (store: StateStore) => store.update('limit', 60_000, (current) => { const used = Number((current as { used?: number } | undefined)?.used ?? 0) + 10; if (used > 100) throw new PaymentError('limit_exceeded', 'too much'); return { used }; });
    const done = await Promise.allSettled(Array.from({ length: 40 }, (_, at) => spend(stores[at % 4]!)));
    assert.equal(done.filter(({ status }) => status === 'fulfilled').length, 10);
    assert.deepEqual(await stores[0]!.read!('limit'), { used: 100 });
    assert.equal(await stores[0]!.read!('nothing'), undefined);
  });
  it('lets no server return money that another one has returned, and forgets it for none of them', async () => {
    let sent = 0;
    const shop: Connector = { ...mock, id: 'shop', refund: async (input, context) => { sent += 1; await pause(2); return mock.refund!(input, context); } };
    const clients = servers(6).map((store) => new Payments({ provider: 'shop', connectors: [shop], store }));
    const order = { amount: 10_000, currency: 'SAR', reference: `r-${Math.random()}` };
    const { id } = await clients[0]!.create(order);
    const results = await Promise.allSettled(clients.map((client) => client.refund({ paymentId: id, amount: 4000 })));
    assert.equal(results.filter(({ status }) => status === 'fulfilled').length, 2);
    assert.equal(sent, 2);
    const [again] = servers(1).map((store) => new Payments({ provider: 'shop', connectors: [shop], store }));
    const payment = await again!.retrieve(id);
    assert.deepEqual([payment.status, payment.amountRefunded, isPaid(payment, order)], ['partially_refunded', 8000, false]);
  });
}

describe('the store in memory', () => {
  // One process, so all of them are the same one.
  const store = new MemoryIdempotencyStore();
  behaves((count) => Array.from({ length: count }, () => store));
});

describe('the store in files', () => {
  const folder = mkdtempSync(join(tmpdir(), 'fr-files-'));
  after(() => rmSync(folder, { recursive: true, force: true }));
  behaves((count) => Array.from({ length: count }, () => new FileStore(folder)));
  it('remembers a key and a refund after a restart', () => {
    // Three processes, one after the other.
    const run = (what: string) => execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', `
      import { Payments } from ${JSON.stringify(fileURLToPath(new URL('../src/index.ts', import.meta.url)))};
      import { FileStore } from ${JSON.stringify(fileURLToPath(new URL('../src/store.ts', import.meta.url)))};
      const payments = new Payments({ provider: 'mock', store: new FileStore(${JSON.stringify(join(folder, 'restart'))}) });
      const { id } = await payments.create({ amount: 500, currency: 'SAR', reference: 'r' });
      ${what}`], { encoding: 'utf8' }).trim();
    const refund = "console.log((await payments.refund({ paymentId: id, idempotencyKey: 'k' })).id);";
    assert.equal(run(refund), run(refund));
    assert.equal(run("console.log((await payments.retrieve(id)).status, await payments.refund({ paymentId: id, idempotencyKey: 'other' }).catch(({ code }) => code));"), 'refunded invalid_request');
  });
});

/** The few commands that are used, as Redis does them: one at a time. */
class PretendedRedis implements RedisClient {
  readonly #kept = new Map<string, { value: string; until: number }>();
  #get(key: string): string | null { const had = this.#kept.get(key); return had && had.until > Date.now() ? had.value : null; }
  async get(key: string): Promise<string | null> { await null; return this.#get(key); }
  async set(key: string, value: string, { NX, PX }: { NX?: true; PX: number }): Promise<string | null> { await null; if (NX && this.#get(key) !== null) return null; this.#kept.set(key, { value, until: Date.now() + PX }); return 'OK'; }
  async del(key: string): Promise<number> { await null; return Number(this.#kept.delete(key)); }
  async eval(_: string, { keys: [key = ''], arguments: [before, next = '', ttl] }: { keys: string[]; arguments: string[] }): Promise<number> { await null; if ((this.#get(key) ?? '') !== before) return 0; this.#kept.set(key, { value: next, until: Date.now() + Number(ttl) }); return 1; }
}
describe('the store in Redis, with a pretended one', () => {
  const client = new PretendedRedis();
  behaves((count) => Array.from({ length: count }, () => redisStore(client)));
  it('fails safely when it is away: nothing was sent', async () => {
    const no = async () => { throw new Error('ECONNREFUSED'); };
    await assert.rejects(runOnce(redisStore({ get: no, set: no, del: no, eval: no }), 'x', 'y', 1000, async () => assert.fail('it ran')), (error: PaymentError) => error.code === 'configuration_error' && error.outcome === 'not_processed');
  });
});

describe('the store in Redis', { skip: !process.env['REDIS_URL'] }, () => {
  const clients: (RedisClient & { connect(): Promise<unknown>; close(): Promise<void>; flushDb(): Promise<unknown> })[] = [];
  before(async () => {
    const { createClient } = tools<{ createClient(options: object): (typeof clients)[number] }>('redis');
    for (let at = 0; at < 3; at += 1) { clients.push(createClient({ url: process.env['REDIS_URL'] })); await clients[at]!.connect(); }
    await clients[0]!.flushDb();
  });
  after(async () => { for (const client of clients) await client.close(); });
  behaves((count) => Array.from({ length: count }, (_, at) => redisStore(clients[at % 3]!)));
});

describe('the store in PostgreSQL', { skip: !process.env['DATABASE_URL'] }, () => {
  let pool: PostgresPool & { end(): Promise<void> };
  before(async () => {
    const { Pool } = tools<{ Pool: new (options: object) => typeof pool }>('pg');
    pool = new Pool({ connectionString: process.env['DATABASE_URL'], max: 20 });
    await pool.query('DROP TABLE IF EXISTS bridrail_state, bridrail_audit');
    await pool.query(postgresSchema); await pool.query(postgresSchema);
  });
  after(() => pool?.end());
  behaves((count) => Array.from({ length: count }, () => new PostgresState(pool)));
  it('keeps one unbroken audit log for everybody, and notices a change', async () => {
    const entry = (auditId: string, event: 'intent' | 'result') => ({ auditId, event, caller: 'c', operation: 'o', environment: 'sandbox' });
    await Promise.all(Array.from({ length: 30 }, (_, at) => new PostgresState(pool).append(entry(String(at), 'intent'))));
    const state = new PostgresState(pool);
    assert.equal((await state.verifyAudit()).entries, 30); assert.equal((await state.verifyAudit()).brokenAt, undefined); assert.equal((await state.verifyAudit()).unfinished.length, 30);
    await pool.query(`UPDATE bridrail_audit SET entry = (jsonb_set(entry::jsonb, '{amount}', '1'))::json WHERE sequence = 7`);
    assert.equal((await state.verifyAudit()).brokenAt, 7);
  });
  it('fails safely when the database is away: nothing was sent', async () => {
    const away = new PostgresState({ query: async () => { throw new Error('ECONNREFUSED'); }, connect: async () => { throw new Error('ECONNREFUSED'); } });
    await assert.rejects(runOnce(away, 'x', 'y', 1000, async () => assert.fail('it ran')), (error: PaymentError) => error.code === 'configuration_error' && error.outcome === 'not_processed');
  });
});

/** What an application that wrote its own store against 0.1 has: only these three. */
describe('a store of your own that cannot do more than claim, put and delete', () => {
  it('still counts the refunds of all servers together', async () => {
    const kept = new Map<string, string>();
    const store = () => ({
      claim: async (key: string, record: IdempotencyRecord) => { await null; const had = kept.get(key); if (had) return JSON.parse(had) as IdempotencyRecord; kept.set(key, JSON.stringify(record)); return undefined; },
      put: async (key: string, record: IdempotencyRecord) => { await pause(1); kept.set(key, JSON.stringify(record)); },
      delete: async (key: string) => { kept.delete(key); },
    });
    const clients = Array.from({ length: 8 }, () => new Payments({ provider: 'mock', store: store() }));
    const { id } = await clients[0]!.create({ amount: 1000, currency: 'SAR', reference: 'r' });
    const results = await Promise.allSettled(clients.map((client) => client.refund({ paymentId: id, amount: 300 })));
    assert.equal(results.filter(({ status }) => status === 'fulfilled').length, 3);
    assert.equal((await clients[7]!.retrieve(id)).amountRefunded, 900);
  });
});
