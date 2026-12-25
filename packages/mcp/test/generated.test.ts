// Writes what generate_integration returns to disk, compiles the TypeScript, and runs it against the packed SDK.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { Payments } from 'bridrail-fintech';
import { signMockWebhook, simulatorFetch, startSimulator } from 'bridrail-fintech/testing';
import { FRAMEWORKS, TASKS } from '../src/integrations.ts';
import { call, fixtures, ok } from './helpers.ts';

const root = join(import.meta.dirname, '..');
const workspace = mkdtempSync(join(root, '.generated-'));
after(() => rmSync(workspace, { recursive: true, force: true }));
symlinkSync(join(root, 'node_modules'), join(workspace, 'node_modules'));
writeFileSync(join(workspace, 'package.json'), '{"type":"module"}');
process.env['PUBLIC_URL'] = 'http://localhost:3000';
process.env['PAYMENT_PROVIDER'] = 'mock';

let count = 0;
/** Every call gets a directory of its own, so that no module and no order is shared between tests. */
async function generate(input: object): Promise<{ directory: string; load: (path: string) => Promise<any>; body: any }> {
  const body = await ok('generate_integration', input);
  const directory = join(workspace, `case-${count += 1}`);
  for (const { path, content } of body.files) {
    mkdirSync(dirname(join(directory, path)), { recursive: true });
    writeFileSync(join(directory, path), content);
  }
  const load = async (path: string) => {
    if (path.endsWith('.mjs')) return import(pathToFileURL(join(directory, path)).href);
    throw new Error('Bundle TypeScript first');
  };
  return { directory, load, body };
}

/** The TypeScript files as one module, the way Next.js resolves them. They share their orders. */
async function bundle(directory: string, exported: Record<string, string>): Promise<any> {
  const outfile = join(directory, 'bundle.mjs');
  await build({
    stdin: { contents: Object.entries(exported).map(([name, path]) => `export * as ${name} from './${path}';`).join('\n'), resolveDir: directory, loader: 'ts' },
    outfile, bundle: true, format: 'esm', platform: 'node', packages: 'external', alias: { '@': directory }, jsx: 'automatic', logLevel: 'silent',
  });
  return import(pathToFileURL(outfile).href);
}

async function listen(handler: RequestListener | Server): Promise<{ url: string; close: () => void }> {
  const server = typeof handler === 'function' ? createServer(handler) : handler;
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

const event = (paymentId: string, id = 'evt-1') => JSON.stringify({ id, paymentId });
/** What the worker ships after the work, run twice as a job would, and what was put on the list for people. */
async function shipped(t: any, shop: { ship: () => Promise<void> }, work: () => Promise<void>): Promise<{ sent: string[]; people: string[] }> {
  const sent: string[] = [];
  const people: string[] = [];
  const log = t.mock.method(console, 'log', (...parts: unknown[]) => { if (parts[0] === 'ship') sent.push(String(parts[1])); });
  const error = t.mock.method(console, 'error', (...parts: unknown[]) => { if (parts[0] === 'For a person:') people.push(String(parts[3])); });
  try { await work(); await shop.ship(); await shop.ship(); } finally { log.mock.restore(); error.mock.restore(); }
  return { sent, people };
}

type Send = (path: string, init?: RequestInit) => Promise<Response>;

/** The same shop on each framework, as a function from path to answer. */
async function shop(framework: string, task = 'accept-payment', providers?: string[]): Promise<{ send: Send; close: () => void; ship: () => Promise<void> }> {
  const { directory, load } = await generate({ task, framework, ...(providers ? { providers } : {}) });
  if (framework === 'nextjs') {
    if (task === 'checkout-ui') {
      const { route, worker } = await bundle(directory, { route: 'app/api/checkout/[...path]/route.ts', worker: 'lib/ship.ts' });
      return { ship: () => worker.shipPaidOrders(), close: () => {}, send: (path, init) => route[init?.method ?? 'GET'](new Request(`http://localhost:3000${path}`, init)) };
    }
    const all = task === 'accept-payment';
    const routes = await bundle(directory, { webhooks: 'app/api/webhooks/[provider]/route.ts', worker: 'lib/ship.ts', ...(all ? { pay: 'app/api/orders/[reference]/pay/route.ts', back: 'app/api/orders/[reference]/return/route.ts' } : {}) });
    return {
      ship: () => routes.worker.shipPaidOrders(),
      close: () => {},
      send: async (path, init) => {
        const request = new Request(`http://localhost:3000/api${path}`, init);
        const [area, reference, action] = path.split('/').filter(Boolean);
        if (area === 'webhooks') return routes.webhooks.POST(request);
        return routes[action === 'pay' ? 'pay' : 'back'][init?.method ?? 'GET'](request, { params: Promise.resolve({ reference }) });
      },
    };
  }
  const module = await load('server.mjs');
  const { shipPaidOrders: ship } = await load('ship.mjs');
  if (framework === 'hono') return { ship, close: () => {}, send: async (path, init) => module.app.request(`http://localhost:3000${path}`, init) };
  const { url, close } = await listen(framework === 'express' ? module.app : module.server);
  return { ship, close, send: (path, init) => fetch(url + path, { redirect: 'manual', ...init }) };
}

for (const framework of FRAMEWORKS) {
  test(`accept-payment on ${framework}: pay, come back, webhooks`, async (t) => {
    const { send, close, ship } = await shop(framework);
    const seen = await shipped(t, { ship }, async () => {
      const started = await send('/orders/order_123/pay', { method: 'POST' });
      assert.equal(started.status, 303);
      const page = started.headers.get('location')!;
      assert.match(page, /^https:\/\/mock\.invalid\/pay\//);
      assert.equal((await send('/orders/nobody/pay', { method: 'POST' })).status, 404);

      const id = `mock:${page.split('/').at(-1)}`;
      const forged = await send('/webhooks/mock', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mock-signature': '0'.repeat(64) }, body: event(id) });
      assert.equal(forged.status, 401);
      const genuine = () => send('/webhooks/mock', { method: 'POST', headers: { 'content-type': 'application/json', ...signMockWebhook(event(id)) }, body: event(id) });
      assert.equal((await genuine()).status, 200);
      assert.equal((await genuine()).status, 200);
      assert.deepEqual(await (await send('/orders/order_123/return')).json(), { status: 'paid' });
      // A paid order cannot be paid again.
      assert.equal((await send('/orders/order_123/pay', { method: 'POST' })).status, 409);
    });
    close();
    assert.deepEqual(seen, { sent: ['order_123'], people: [] }, 'shipped once');
  });

  test(`webhooks on ${framework}`, async (t) => {
    const { send, close, ship } = await shop(framework, 'webhooks');
    const payment = await new Payments({ provider: 'mock' }).create({ amount: 15000, currency: 'SAR', reference: 'order_123' });
    const seen = await shipped(t, { ship }, async () => {
      for (const [id, name] of [[payment.id, 'evt-1'], [payment.id, 'evt-1'], [payment.id, 'evt-2']]) {
        const body = event(id!, name);
        assert.equal((await send('/webhooks/mock', { method: 'POST', headers: { 'content-type': 'application/json', ...signMockWebhook(body) }, body })).status, 200);
      }
    });
    close();
    assert.deepEqual(seen, { sent: ['order_123'], people: [] }, 'once, for three deliveries');
  });

  test(`checkout-ui on ${framework}: list, pay, return`, async (t) => {
    const { send, close, ship } = await shop(framework, 'checkout-ui');
    const seen = await shipped(t, { ship }, async () => {
      const session: any = await (await send('/api/checkout/session?order=order_123')).json();
      assert.equal(session.status, 'open');
      assert.equal(session.methods[0].id, 'card');
      const paid: any = await (await send('/api/checkout/pay', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ order: 'order_123', method: 'card', locale: 'ar' }) })).json();
      assert.equal(paid.next.type, 'redirect');
      const back = await send('/api/checkout/return?order=order_123');
      assert.equal(back.status, 303);
      assert.equal(back.headers.get('location'), 'http://localhost:3000/orders/order_123');
      assert.deepEqual(await (await send('/api/checkout/status?order=order_123')).json(), { status: 'paid' });
      if (framework !== 'nextjs') {
        const page = await (await send('/orders/order_123"><script>')).text();
        assert.match(page, /<fr-checkout order="order_123(?:script|22script|223E3Cscript3E)?" locale="ar">/);
        assert.match(await (await send('/checkout.min.js')).text(), /fr-checkout/);
      }
    });
    close();
    assert.deepEqual(seen, { sent: ['order_123'], people: [] });
  });
}

test('the customer is handed over in all three ways, with text made safe', async () => {
  const { load } = await generate({ task: 'accept-payment' });
  const { handOver } = await load('hand-over.mjs');
  assert.equal(handOver({ type: 'redirect', url: 'https://pay.example/1' }, '/r').headers.get('location'), 'https://pay.example/1');
  const form = await handOver({ type: 'form', url: 'https://pay.example', fields: { a: '"><script>' } }, '/r').text();
  assert.ok(form.includes('value="&#34;&#62;&#60;script&#62;"') && !form.includes('"><script>'));
  assert.match(await handOver({ type: 'widget', scriptUrl: 'https://pay.example/w.js', integrity: 'sha384-x', brands: 'MADA VISA' }, '/r').text(), /integrity="sha384-x" .*data-brands="MADA VISA"/);
});

test('failover: the next provider after a refused connection, nobody after a lost answer', async (t) => {
  process.env['MOYASAR_SECRET_KEY'] = 'sk_test_practice0123';
  process.env['TAP_SECRET_KEY'] = 'sk_test_practice0123';
  const practice = await startSimulator();
  const send = simulatorFetch(practice.url, globalThis.fetch.bind(globalThis));
  let broken: (() => never) | undefined;
  const asked: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const { host } = new URL(url);
    asked.push(host);
    if (host === 'api.moyasar.com' && broken) broken();
    return send(url, init);
  });
  try {
    const { load } = await generate({ task: 'failover', providers: ['moyasar', 'tap'] });
    const { plan } = await load('payments.mjs');
    const { startPayment } = await load('shop.mjs');
    const { addOrder, findOrder, listForPeople } = await load('orders.mjs');
    for (const reference of ['f1', 'f2', 'f3']) await addOrder({ reference, amount: 15000, currency: 'SAR', status: 'open', attempt: 1 });
    assert.deepEqual((await plan({ amount: 15000, currency: 'SAR', reference: 'f0', returnUrl: 'https://shop.example/return', customer: { firstName: 'Noura', email: 'noura@example.com' } })).candidates, ['moyasar', 'tap']);
    assert.deepEqual(asked, []);
    await startPayment('f1');
    assert.match((await findOrder('f1')).paymentId, /^moyasar:/);
    broken = () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); };
    await startPayment('f2');
    assert.match((await findOrder('f2')).paymentId, /^tap:/);
    asked.length = 0;
    broken = () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); };
    t.mock.method(console, 'error', () => {});
    assert.deepEqual(await startPayment('f3'), { status: 'unresolved' });
    assert.deepEqual(await startPayment('f3'), { status: 'unresolved' });
    assert.deepEqual(asked, ['api.moyasar.com'], 'nobody else was asked, and nothing was repeated');
    assert.equal((await listForPeople()).length, 1);
  } finally {
    await practice.close();
    delete process.env['MOYASAR_SECRET_KEY'];
    delete process.env['TAP_SECRET_KEY'];
  }
});

test('all TypeScript compiles under strict, and the React component renders', async () => {
  const directories: string[] = [];
  for (const task of TASKS) for (const providers of [['mock', 'mock'], ['tabby', 'tamara']]) {
    const { directory } = await generate({ task, framework: 'nextjs', providers: task === 'failover' ? ['moyasar', 'tap'] : providers });
    directories.push(directory);
    writeFileSync(join(directory, 'tsconfig.json'), JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, target: 'ES2023', lib: ['ES2023', 'DOM', 'DOM.Iterable'], module: 'ESNext', moduleResolution: 'Bundler', jsx: 'react-jsx', skipLibCheck: true, types: ['node'], paths: { '@/*': ['./*'] } }, include: ['**/*.ts', '**/*.tsx'],
    }));
  }
  for (const directory of directories) {
    const { status, stdout } = spawnSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-p', directory], { encoding: 'utf8' });
    assert.equal(status, 0, `${directory}\n${stdout}`);
  }
  const { directory } = await generate({ task: 'checkout-ui', framework: 'nextjs' });
  const { pay } = await bundle(directory, { pay: 'app/orders/[reference]/pay.tsx' });
  const { renderToString } = await import('react-dom/server');
  const { createElement } = await import('react');
  assert.match(renderToString(createElement(pay.Pay, { order: 'order_123', locale: 'ar' })), /<fr-checkout[^>]*order="order_123"/);
});

test('what cannot be done is refused with a reason', async () => {
  const code = async (input: object) => (await call('generate_integration', input)).body.error?.code;
  assert.equal(await code({ task: 'refund', providers: ['paylink'] }), 'unsupported_by_provider');
  assert.equal(await code({ task: 'authorize-capture', providers: ['moyasar'] }), 'unsupported_by_provider');
  assert.equal(await code({ task: 'accept-payment', providers: ['telr'] }), 'provider_planned');
  assert.equal(await code({ task: 'failover', providers: ['tap'] }), 'invalid_input');
  assert.equal(await code({ task: 'saved-cards' }), 'invalid_input');
  assert.equal(await code({ task: 'refund', framework: 'django' }), 'invalid_input');
});

test('every combination: variables, notes in both languages, and no key in the code', async () => {
  const usable = fixtures.providers.filter(({ status }) => status !== 'Planned').map(({ id }) => id);
  for (const task of TASKS) for (const framework of FRAMEWORKS) {
    const body = await ok('generate_integration', { task, framework, providers: ['mock', 'tap'], lang: 'ar' });
    assert.ok(body.safety.length >= 4 && body.safety.every((note: string) => /[\u0621-\u064a]/.test(note)));
    assert.ok(body.environment.some(({ name, secret }: any) => name === 'TAP_SECRET_KEY' && secret));
    assert.match(body.install.join(), /^npm install bridrail-fintech(?: [a-z][a-z-]*)*$/, 'by name, from npm');
    for (const { content } of body.files) assert.ok(!/sk_|SECRET_KEY/.test(content));
  }
  for (const id of usable) await ok('generate_integration', { task: 'accept-payment', providers: [id] });
});
