// Several shop servers, one PostgreSQL, and everybody pressing at once; one server is killed in the middle. The provider
// is pretended, the database and the processes are real. The servers share nothing of ours: only the shop's own orders.
//   npm install --no-save --prefix <directory> pg
//   npm run build && DATABASE_URL=postgres://… TOOLS=<directory> node test/servers.mjs
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Payments } from 'bridrail-fintech';
import { checkoutRoute } from '../dist/server.js';

const { Pool } = createRequire(join(process.env.TOOLS ?? '.', 'package.json'))('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 15 });
const SHOP = 'https://shop.example';

if (process.env.PROVIDER) {
  // One shop server. This is all a merchant writes: two queries.
  const send = (url, init) => fetch(process.env.PROVIDER + new URL(url).pathname, init);
  const route = checkoutRoute(new Payments({ provider: 'tap', credentials: { secretKey: 'sk_test_servers' }, fetch: send }), {
    url: `${SHOP}/api/checkout`, resultUrl: (id) => `${SHOP}/${id}`,
    order: async (id) => { const { rows: [row] } = await pool.query('SELECT * FROM shop_orders WHERE id = $1', [id]); return row && { amount: row.amount, currency: 'SAR', country: 'SA', customer: { firstName: 'Noura', phone: '+966501234567' }, attempts: row.attempts, status: row.status, version: row.version }; },
    save: async (id, { attempts, status, before }, was) => {
      // The order and what follows from it are written together, so that a crash cannot come between them.
      const { rows: [{ written }] } = await pool.query(`WITH changed AS (UPDATE shop_orders SET attempts = $2, status = $3, version = version + 1 WHERE id = $1 AND version = $4 RETURNING id),
        sent AS (INSERT INTO shop_parcels (id) SELECT id FROM changed WHERE $5) SELECT count(*)::int AS written FROM changed`, [id, JSON.stringify(attempts), status, was.version, status === 'paid' && before !== 'paid']);
      return written === 1;
    },
  });
  const server = createServer(async (request, response) => {
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    const answer = await route(new Request(SHOP + request.url, { method: request.method, headers: request.headers, ...(request.method === 'POST' ? { body: Buffer.concat(chunks) } : {}) }));
    response.writeHead(answer.status, { 'content-type': 'application/json' }).end(await answer.text());
  });
  server.listen(0, '127.0.0.1', () => process.send(server.address().port));
} else {
  const made = new Map(); let next = 0;
  const provider = createServer(async (request, response) => {
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    await new Promise((done) => { setTimeout(done, 3 + Math.random() * 15); });
    const answer = (body) => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (request.method === 'POST') { const sent = JSON.parse(Buffer.concat(chunks)); const id = `chg_${++next}`; made.set(id, { id, status: 'INITIATED', amount: sent.amount, currency: sent.currency, reference: sent.reference, transaction: { url: `https://pay.example/${id}` } }); return answer(made.get(id)); }
    return answer(made.get(request.url.split('/').at(-1)) ?? {});
  });
  await new Promise((done) => { provider.listen(0, '127.0.0.1', done); });
  await pool.query('DROP TABLE IF EXISTS shop_orders, shop_parcels');
  await pool.query(`CREATE TABLE shop_orders (id text PRIMARY KEY, amount int NOT NULL, status text NOT NULL DEFAULT 'open', attempts jsonb NOT NULL DEFAULT '[]', version int NOT NULL DEFAULT 0); CREATE TABLE shop_parcels (id text NOT NULL);`);
  const ORDERS = 120; const ids = Array.from({ length: ORDERS }, (_, at) => `S-${at}`);
  await pool.query('INSERT INTO shop_orders (id, amount) SELECT unnest($1::text[]), 24900', [ids]);
  const start = () => new Promise((done) => { const child = fork(fileURLToPath(import.meta.url), { env: { ...process.env, PROVIDER: `http://127.0.0.1:${provider.address().port}` }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] }); child.once('message', (port) => done({ child, port })); });
  const servers = await Promise.all([start(), start(), start(), start()]);
  const ask = async ({ port }, path, body) => { try { return await (await fetch(`http://127.0.0.1:${port}/api/checkout/${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})).json(); } catch { return { error: 'no answer' }; } };
  const everywhere = (work) => Promise.all(ids.flatMap((id) => servers.map((server) => work(server, id))));
  const report = {};

  // Every order is paid for on four servers in the same moment, twice; one server dies on the way.
  setTimeout(() => servers[3].child.kill('SIGKILL'), 120);
  for (let round = 0; round < 2; round += 1) await everywhere((server, id) => ask(server, 'pay', { order: id, method: 'card' }));
  servers[3] = await start();
  const pages = new Map(); for (const { reference } of made.values()) pages.set(reference.order, (pages.get(reference.order) ?? 0) + 1);
  report['orders with more than one payment page'] = [...pages.values()].filter((count) => count > 1).length;

  // They pay, and all servers find out at once.
  for (const charge of made.values()) charge.status = 'CAPTURED';
  for (let round = 0; round < 3; round += 1) await everywhere((server, id) => ask(server, 'status?order=' + id));
  const { rows: states } = await pool.query('SELECT o.id, o.status, jsonb_array_length(o.attempts) AS tries, (SELECT count(*)::int FROM shop_parcels p WHERE p.id = o.id) AS parcels FROM shop_orders o');
  const paid = states.filter(({ status }) => status === 'paid');
  report['orders paid'] = paid.length; report['orders the crash left open'] = states.length - paid.length;
  report['paid orders not sent exactly once'] = paid.filter(({ parcels }) => parcels !== 1).length;
  report['parcels for unpaid orders'] = states.filter(({ status, parcels }) => status !== 'paid' && parcels > 0).length;
  // Money that came in for an order the shop did not record: only possible for the server that died before it could answer.
  report['payments the shop does not know'] = [...made.values()].filter(({ reference }) => states.find(({ id }) => id === reference.order).tries === 0).length;
  console.table(report);
  assert.equal(report['orders with more than one payment page'], 0); assert.equal(report['paid orders not sent exactly once'], 0); assert.equal(report['parcels for unpaid orders'], 0); 
  // What the dead server had just written down is found out about once it is clear that it will not answer any more.
  await pool.query("UPDATE shop_orders SET attempts = replace(attempts::text, extract(year from now())::text || '-', '2020-')::jsonb WHERE status = 'open'");
  await everywhere((server, id) => ask(server, 'status?order=' + id)); await everywhere((server, id) => ask(server, 'status?order=' + id));
  const { rows: [{ stuck }] } = await pool.query("SELECT count(*)::int AS stuck FROM shop_orders WHERE status <> 'paid' AND NOT (status = 'open' AND NOT attempts::text LIKE '%asking%')");
  console.log(`orders that still wait for the dead server: ${stuck}`); assert.equal(stuck, 0);
  for (const { child } of servers) child.kill();
  provider.close(); provider.closeAllConnections();
}
if (!process.env.PROVIDER) { await pool.end(); console.log('✓ four servers, one of them killed: no order was paid twice or sent twice'); process.exit(); }
