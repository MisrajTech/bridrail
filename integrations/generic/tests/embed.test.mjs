// One script tag in a stranger's page, the real checkout in the frame, and a payment, in a real browser. Skipped without Playwright.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import test from 'node:test';
import { Readable } from 'node:stream';

let chromium;
try { ({ chromium } = createRequire(join(execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim(), 'x.js'))('playwright')); } catch { /* skipped below */ }

test('embedded in another site', { skip: !chromium && 'Playwright is not installed' }, async (t) => {
  const sdk = new URL('../../../sdk/', import.meta.url);
  const { Payments } = await import(new URL('dist/index.js', sdk));
  const { startSimulator } = await import(new URL('dist/testing/index.js', sdk));
  const { checkoutRoute } = await import(new URL('packages/checkout/dist/server.js', sdk));
  const simulator = await startSimulator();
  const orders = new Map([['4471', { amount: 15000, currency: 'SAR', description: 'Order' }]]);
  const serve = async (handle) => { const server = createServer(handle); await new Promise((done) => { server.listen(0, '127.0.0.1', done); }); return { server, url: `http://127.0.0.1:${server.address().port}` }; };
  let route;
  const shop = await serve(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://x');
    if (pathname.startsWith('/api/checkout')) {
      const answer = await route(new Request(`${shop.url}${request.url}`, { method: request.method, headers: request.headers, ...(request.method === 'POST' ? { body: Readable.toWeb(request), duplex: 'half' } : {}) }));
      response.writeHead(answer.status, Object.fromEntries(answer.headers)); response.end(Buffer.from(await answer.arrayBuffer())); return;
    }
    if (pathname.startsWith('/sdk/')) { response.writeHead(200, { 'content-type': 'text/javascript' }).end(readFileSync(new URL(`dist/${pathname.slice(5)}`, sdk))); return; }
    if (pathname.startsWith('/dist/')) { response.writeHead(200, { 'content-type': 'text/javascript' }).end(readFileSync(new URL(`packages/checkout${pathname}`, sdk))); return; }
    if (pathname.endsWith('.js')) { response.writeHead(200, { 'content-type': 'text/javascript' }).end(readFileSync(new URL(`../embed${pathname}`, import.meta.url))); return; }
    response.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': `frame-ancestors ${site.url}` }).end(`<!doctype html><html lang="en"><script type="importmap">{"imports":{"bridrail-fintech":"/sdk/index.js","bridrail-fintech/browser":"/sdk/browser.js"}}</script><fr-checkout></fr-checkout><script type="module">
      import { createCheckout } from '/dist/headless.js'; import '/dist/index.js'; import { inFrame } from '/bridrail-frame.js';
      window.client = inFrame(document.querySelector('fr-checkout'), createCheckout, { order: '4471', endpoint: '/api/checkout' });</script>`);
  });
  const site = await serve((request, response) => { response.writeHead(200, { 'content-type': 'text/html' }).end(request.url === '/thanks' ? 'thanks' : `<!doctype html><html lang="en"><h1>Another site</h1><script src="${shop.url}/bridrail-embed.js" data-order="4471" data-page="${shop.url}/pay" async></script>`); });
  route = checkoutRoute(new Payments({ providers: { moyasar: { credentials: { secretKey: 'sk_test_x' } } }, fetch: simulator.fetch }), {
    url: `${shop.url}/api/checkout`, resultUrl: () => `${site.url}/thanks`, order: (id) => orders.get(id), save: (id, { attempts, status }) => { orders.set(id, { ...orders.get(id), attempts, status }); },
  });
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  t.after(async () => { await browser.close(); for (const { server } of [shop, site]) { server.closeAllConnections(); server.close(); } await simulator.close(); });
  const page = await browser.newPage();
  const phases = [];
  await page.exposeFunction('heard', (phase) => phases.push(phase));
  await page.addInitScript(() => addEventListener('bridrail', ({ detail }) => window.heard(detail.phase)));
  await page.goto(site.url);
  const frame = page.frameLocator('iframe');
  const button = frame.getByRole('button', { name: /pay/i }).last();
  await button.waitFor();
  const height = await page.locator('iframe').evaluate((node) => node.getBoundingClientRect().height);
  assert.ok(height > 100 && height !== 420, `the frame has the height of its content (${height})`);
  // The site around it cannot send the customer anywhere by pretending to be the frame.
  await page.evaluate(() => window.postMessage({ from: 'bridrail', do: 'leave', next: { type: 'redirect', url: 'https://evil.example/' } }, '*'));
  await page.waitForTimeout(100);
  assert.equal(new URL(page.url()).origin, site.url, 'a message that is not from the frame does nothing');
  await button.click();
  await page.waitForURL(/\/page\//);
  assert.ok(page.url().startsWith(simulator.url), 'the provider has the whole window, and its address can be seen');
  // The customer pays: what the practice page's own form would send.
  await page.evaluate(() => { const form = Object.assign(document.createElement('form'), { method: 'POST' }); form.append(Object.assign(document.createElement('input'), { name: 'do', value: 'paid' })); document.body.append(form); form.submit(); });
  await page.waitForURL(`${site.url}/thanks`);
  assert.equal(orders.get('4471').status, 'paid');
  assert.ok(phases.includes('ready') && phases.includes('leaving'), phases.join());
});
