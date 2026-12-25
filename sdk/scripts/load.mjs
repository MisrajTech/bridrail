// What the checkout costs under load: requests a second, how long the slowest take, and above all how often a
// provider is asked. The provider is pretended and answers after PROVIDER_MS (default 5), so this measures our own
// work and not theirs.   npm run checkout && node scripts/load.mjs
import { pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const [core, checkout] = [process.env.CORE ?? join(root, 'dist'), process.env.CHECKOUT ?? join(root, 'packages/checkout/dist')];
const load = (path) => import(pathToFileURL(path).href);
const { Payments } = await load(join(core, 'index.js'));
const { createGateway } = await load(join(core, 'gateway/server.js'));
const { checkoutRoute } = await load(join(checkout, 'server.js'));
const PROVIDER_MS = Number(process.env.PROVIDER_MS ?? 5);

let asked = 0; let next = 0; const known = new Map();
/** Speaks the little of Tap's API that is needed. */
const provider = async (url, init = {}) => {
  asked += 1;
  await new Promise((done) => { setTimeout(done, PROVIDER_MS); });
  const path = new URL(url).pathname;
  if (init.method === 'POST' && path.endsWith('/charges')) {
    const sent = JSON.parse(init.body); const id = `chg_${++next}`;
    known.set(id, { id, status: 'INITIATED', amount: sent.amount, currency: sent.currency, reference: sent.reference, transaction: { url: `https://pay.example/${id}` } });
    return Response.json(known.get(id));
  }
  return Response.json(known.get(path.split('/').at(-1)) ?? { data: [...known.values()].slice(0, 0) });
};
const orders = new Map();
const payments = new Payments({ provider: 'tap', credentials: { secretKey: 'sk_test_load' }, fetch: provider });
const route = checkoutRoute(payments, { url: 'https://shop.example/api/checkout', resultUrl: (id) => `https://shop.example/${id}`, order: (id) => orders.get(id), save: (id, change) => { orders.set(id, { ...orders.get(id), attempts: change.attempts, status: change.status }); } });
const open = (id) => orders.set(id, { amount: 24900, currency: 'SAR', country: 'SA', customer: { firstName: 'Noura', phone: '+966501234567' } });
const call = (path, body) => route(new Request(`https://shop.example/api/checkout/${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}));

const rows = [];
async function measure(what, total, width, work) {
  asked = 0; const times = []; let at = 0;
  const began = performance.now();
  await Promise.all(Array.from({ length: width }, async () => { while (at < total) { const mine = at++; const from = performance.now(); await work(mine); times.push(performance.now() - from); } }));
  const seconds = (performance.now() - began) / 1000;
  times.sort((a, b) => a - b);
  rows.push({ what, 'per second': Math.round(total / seconds), 'median ms': +times[times.length >> 1].toFixed(1), 'p99 ms': +times[Math.floor(times.length * 0.99)].toFixed(1), 'provider calls each': +(asked / total).toFixed(2) });
}
const must = async (answer, status = 200) => { const got = await answer; if (got.status !== status) throw new Error(`${got.status} ${await got.text()}`); return got.json(); };
for (let i = 0; i < 4000; i += 1) open(`L-${i}`);
await measure('open the checkout, new order', 4000, 100, (i) => must(call(`session?order=L-${i}`)));
await measure('press pay', 4000, 100, (i) => must(call('pay', { order: `L-${i}`, method: 'card' })));
await measure('press pay again, page still open', 2000, 100, (i) => must(call('pay', { order: `L-${i}`, method: 'card' })));
await measure('ask for the status, open order', 4000, 100, (i) => must(call(`status?order=L-${i}`)));
await measure('one order asked 2000 times by a script', 2000, 20, () => must(call('status?order=L-1')));
for (const charge of known.values()) charge.status = 'CAPTURED';
await measure('back from paying', 4000, 100, (i) => must(call(`status?order=L-${i}`)));
await measure('look at a paid order again', 4000, 100, (i) => must(call(`session?order=L-${i}`)));

const gateway = createGateway({ payments, apiKey: 'load-test-key-0123456789' });
await new Promise((done) => { gateway.listen(0, '127.0.0.1', done); });
const { port } = gateway.address();
const send = (path, body) => fetch(`http://127.0.0.1:${port}${path}`, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer load-test-key-0123456789', 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
await measure('gateway: create a payment', 3000, 50, (i) => must(send('/v1/payments', { amount: 100, currency: 'SAR', reference: `G-${i}`, returnUrl: 'https://shop.example', customer: { firstName: 'N', phone: '+966501234567' } }), 201));
gateway.close(); gateway.closeAllConnections();
console.table(rows);
console.log(`memory in use: ${Math.round(process.memoryUsage().heapUsed / 1048576)} MB`);
if (process.env.JSON_OUT) (await import('node:fs')).writeFileSync(process.env.JSON_OUT, JSON.stringify(rows, null, 1));
