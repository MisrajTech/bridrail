// Idempotency keys and refunds of several servers in your own Redis, with the `redis` package: npm install redis
//   REDIS_URL=redis://127.0.0.1:6379 node examples/redis-store.mjs
import { Payments } from 'bridrail-fintech';
import { redisStore } from 'bridrail-fintech/store';
import { createClient } from 'redis';

const client = await createClient({ url: process.env.REDIS_URL }).connect();
const server = () => new Payments({ provider: 'mock', store: redisStore(client) });
const request = { amount: 15000, currency: 'SAR', reference: `order-${Date.now()}` };

// Two servers, one key: one payment.
const one = await server().create({ ...request, idempotencyKey: request.reference });
const two = await server().create({ ...request, idempotencyKey: request.reference });
console.log(one.id === two.id ? 'the second server got the first payment' : 'two payments');
await client.close();
