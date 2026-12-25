# Stores: what has to outlast the process

Bridrail keeps no payments and no books. Four small things it has to remember, or it would make mistakes with money:

| | Why | For how long |
| --- | --- | --- |
| Idempotency keys, with the first result | The same key again is the same payment | a day (`idempotencyTtlMs`); 30 days when the outcome is unknown |
| Webhook ids that were handled | A repeat does nothing | a day |
| What was refunded of each payment | [Refunds never come to more than was paid](safety.md#one-payment-one-total-of-refunds), and `isPaid` is false after one | 400 days |
| Attempts and counters of agents | Limits, and one approval for one execution | up to 400 days |

Without a `store` all of that is in the memory of one process, which is right for trying things out and for tests. In production
Bridrail warns once on the console. If memory is what you want, say so with `store: new MemoryIdempotencyStore()`.

```js
import { Payments } from 'bridrail-fintech';
import { FileStore, PostgresState, postgresSchema, redisStore } from 'bridrail-fintech/store';
```

## Which one

| You run | Use |
| --- | --- |
| One server with a disk, one or more processes | `FileStore` |
| Several servers, or functions that come and go (Vercel, Cloud Run, Lambda) | `PostgresState` or `redisStore` |
| The gateway or the command line | nothing: they use files in `--state` already |
| Only the checkout | It does not pay twice even with memory, because your order is its lock. A store still keeps refunds for `isPaid` |

## Files

```js
const payments = new Payments({ store: new FileStore('/var/lib/shop/bridrail') });
```

Every write is on the disk before anything goes to a provider. Several processes of one machine may share the directory. Keep it on
a local disk, out of what your web server serves, and in your backups. It holds payments as returned, and only its owner can read it.

## PostgreSQL

```js
import pg from 'pg';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
await pool.query(postgresSchema);        // once, with your migrations: two tables, bridrail_state and bridrail_audit

const payments = new Payments({ store: new PostgresState(pool) });
```

It takes your own pool and brings no driver. Expired rows are removed now and then; `prune()` does it when you like. It is also a
`StateStore` and an `AuditLog`, so an [engine or a gateway on several machines](gateway.md#running-it) can share limits and one
audit log with it: [`examples/postgres-state.ts`](../examples/postgres-state.ts).

## Redis

```js
import { createClient } from 'redis';

const client = await createClient({ url: process.env.REDIS_URL }).connect();
const payments = new Payments({ store: redisStore(client) });
```

For the `redis` package. For another client, pass an object with its `get`, `set`, `del` and `eval` in the same form
(`RedisClient`). A key that Redis drops early is a payment that could be made twice, so set `maxmemory-policy noeviction` and use
append-only persistence. [`examples/redis-store.mjs`](../examples/redis-store.mjs)

## Your own

`IdempotencyStore` has three functions: `claim`, `put` and `delete`. `claim` has to be atomic: of two that ask at the same moment, one
gets `undefined` and the other the record. That is enough for everything here. With `update` as well (`StateStore`), a value is read
and changed in one step, and with `read` it is looked at without a write. Then it also serves the engine.

## Tested

`test/stores.test.ts` puts every store through the same tests: many that claim one key at once, expiry, limits under parallel
updates, and refunds of one payment from six servers at the same moment. Memory, files, a pretended Redis and a store with only
three functions run every time. Real ones need a database: PostgreSQL 16 and Redis 7 were run on 2026-12-24, and CI runs both.
