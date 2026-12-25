import { PaymentError } from './errors.ts';
import type { IdempotencyRecord, StateStore } from './idempotency.ts';

/** What is used of a client from the `redis` package. */
export interface RedisClient {
  get(key: string): Promise<unknown>;
  set(key: string, value: string, options: { NX?: true; PX: number }): Promise<unknown>;
  del(key: string): Promise<unknown>;
  eval(script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown>;
}

/** Writes only when nobody has written since it was read. */
const SWAP = `if (redis.call('GET', KEYS[1]) or '') ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])
return 1`;

/**
 * Idempotency keys, webhook ids, refunds and spending counters for any number of servers, over your own client:
 *
 *     new Payments({ store: redisStore(await createClient({ url }).connect()) })
 *
 * What it holds must not vanish before its time: use `maxmemory-policy noeviction` and append-only persistence.
 */
export function redisStore(client: RedisClient, prefix = 'bridrail:'): StateStore {
  const text = async (key: string) => { const found = await client.get(prefix + key); return found === null || found === undefined ? undefined : String(found); };
  const guard = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof PaymentError) throw error;
      // Nothing is sent to a provider before the state is written, so a Redis that is away is a safe failure.
      throw new PaymentError('configuration_error', `The payment state in Redis cannot be read or written: ${(error as Error).message}`, { cause: error });
    }
  };
  return {
    claim: (key, record, ttlMs) => guard(async () => {
      // NX makes the claim atomic: two servers can never both be first. It may expire between the two questions.
      for (let tries = 0; tries < 10; tries += 1) {
        const claimed = await client.set(prefix + key, JSON.stringify(record), { NX: true, PX: Math.max(1, ttlMs) });
        if (claimed !== null && claimed !== undefined) return undefined;
        const existing = await text(key);
        if (existing !== undefined) return JSON.parse(existing) as IdempotencyRecord;
      }
      throw new Error('a key kept changing');
    }),
    put: (key, record, ttlMs) => guard(async () => { await client.set(prefix + key, JSON.stringify(record), { PX: Math.max(1, ttlMs) }); }),
    delete: (key) => guard(async () => { await client.del(prefix + key); }),
    read: (key) => guard(async () => { const found = await text(key); return found === undefined ? undefined : JSON.parse(found) as unknown; }),
    update: (key, ttlMs, change) => guard(async () => {
      for (let tries = 0; tries < 200; tries += 1) {
        const before = await text(key);
        const next = JSON.stringify(change(before === undefined ? undefined : JSON.parse(before)));
        if (Number(await client.eval(SWAP, { keys: [prefix + key], arguments: [before ?? '', next, String(Math.max(1, ttlMs))] })) === 1) return;
        await new Promise((resolve) => { setTimeout(resolve, Math.random() * 5); });
      }
      throw new Error('a value kept changing');
    }),
  };
}
