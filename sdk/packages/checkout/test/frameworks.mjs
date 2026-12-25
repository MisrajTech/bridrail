// The same component in Vue, Svelte, Angular and plain HTML, and the island in HTML and React, each paying one order in a
// real browser.
//   npm install --no-save --prefix <directory> vue svelte @angular/core @angular/compiler @angular/common @angular/platform-browser rxjs react react-dom motion esbuild puppeteer-core
//   npm run build && TOOLS=<directory> node test/frameworks.mjs
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { Payments } from 'bridrail-fintech';
import { startSimulator } from 'bridrail-fintech/testing';
import { checkoutRoute } from '../dist/server.js';

const tools = resolve(process.env.TOOLS ?? '.');
const from = createRequire(join(tools, 'package.json'));
const load = async (name) => { const made = await import(pathToFileURL(from.resolve(name)).href); return { ...made.default, ...made }; };
const { build } = await load('esbuild');
const { compile } = await load('svelte/compiler');
const { default: puppeteer } = await import(process.env.PUPPETEER ?? pathToFileURL(from.resolve('puppeteer-core')).href);
const file = (path) => fileURLToPath(new URL(path, import.meta.url));

const svelte = compile(`<script>import 'bridrail-fintech-checkout'; let { order } = $props(); let phase = $state('');</script><fr-checkout {order} locale="ar" onphase={(e) => phase = e.detail.phase}></fr-checkout><p id="heard">{phase}</p>`, { generate: 'client', filename: 'Pay.svelte' }).js.code;
const apps = {
  html: `import 'bridrail-fintech-checkout'; const el = document.createElement('fr-checkout'); el.setAttribute('order', 'html'); el.setAttribute('locale', 'ar'); const p = Object.assign(document.createElement('p'), { id: 'heard' }); el.addEventListener('phase', (e) => { p.textContent = e.detail.phase; }); app.append(el, p);`,
  island: `import 'bridrail-fintech-checkout/island'; const el = document.createElement('fr-island'); el.setAttribute('order', 'island'); el.setAttribute('locale', 'en'); const p = Object.assign(document.createElement('p'), { id: 'heard' }); el.addEventListener('phase', (e) => { p.textContent = e.detail.phase; }); app.append(el, p);`,
  motion: `import { createElement } from 'react'; import { createRoot } from 'react-dom/client'; import { IslandCheckout } from 'template'; createRoot(app).render(createElement(IslandCheckout, { order: 'motion' }));`,
  vue: `import 'bridrail-fintech-checkout'; import { createApp, h, ref } from 'vue'; createApp({ setup() { const phase = ref(''); return () => [h('fr-checkout', { order: 'vue', locale: 'ar', onPhase: (e) => { phase.value = e.detail.phase; } }), h('p', { id: 'heard' }, phase.value)]; } }).mount('#app');`,
  svelte: `import { mount } from 'svelte'; import Pay from 'Pay.svelte'; mount(Pay, { target: app, props: { order: 'svelte' } });`,
  angular: `import '@angular/compiler'; import { Component, CUSTOM_ELEMENTS_SCHEMA, provideZonelessChangeDetection, signal } from '@angular/core'; import { bootstrapApplication } from '@angular/platform-browser'; import 'bridrail-fintech-checkout';
    class Pay { phase = signal(''); order = 'angular'; heard(e) { this.phase.set(e.detail.phase); } }
    const Root = Component({ selector: 'app-pay', schemas: [CUSTOM_ELEMENTS_SCHEMA], template: '<fr-checkout [attr.order]="order" locale="ar" (phase)="heard($event)"></fr-checkout><p id="heard">{{ phase() }}</p>' })(Pay) ?? Pay;
    app.append(document.createElement('app-pay')); bootstrapApplication(Root, { providers: [provideZonelessChangeDetection()] });`,
};
const bundles = {};
for (const [name, contents] of Object.entries(apps)) {
  const made = await build({
    stdin: { contents: `const app = document.getElementById('app');\n${contents}`, resolveDir: tools, loader: 'js' }, bundle: true, jsx: 'automatic', nodePaths: [join(tools, 'node_modules')], alias: { react: join(tools, 'node_modules/react') }, write: false, format: 'esm', target: 'es2022', conditions: ['browser', 'svelte'], define: { 'process.env.NODE_ENV': '"production"', __VUE_OPTIONS_API__: 'true', __VUE_PROD_DEVTOOLS__: 'false', __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false' }, logLevel: 'error',
    plugins: [{ name: 'own', setup(b) { b.onResolve({ filter: /^bridrail-fintech-checkout(\/\w+)?$/ }, ({ path }) => ({ path: file(`../dist/${path.split('/')[1] ?? 'index'}.js`) })); b.onResolve({ filter: /^template$/ }, () => ({ path: file('../templates/island-motion.tsx') })); b.onLoad({ filter: /\.css$/ }, () => ({ contents: '' })); b.onResolve({ filter: /^Pay\.svelte$/ }, () => ({ path: 'Pay.svelte', namespace: 'made' })); b.onLoad({ filter: /.*/, namespace: 'made' }, () => ({ contents: svelte, resolveDir: tools })); } }],
  });
  bundles[name] = made.outputFiles[0].text;
}
const delivery = { chosen: 'standard', options: [{ id: 'standard', name: 'Standard', amount: 0 }, { id: 'express', name: 'Express', amount: 2000 }] };
const orders = new Map(Object.keys(apps).map((name) => [name, { amount: 24900, currency: 'SAR', ...(['island', 'motion'].includes(name) ? { delivery } : {}), customer: { firstName: 'Noura', phone: '+966501234567' } }]));
const simulator = await startSimulator();
const payments = new Payments({ provider: 'tap', credentials: { secretKey: 'sk_test_x' }, fetch: simulator.fetch });
let site = '';
let route;
const server = createServer(async (request, response) => {
  const url = new URL(request.url, site);
  if (url.pathname.startsWith('/api/checkout')) {
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    const answer = await route(new Request(url, { method: request.method, headers: request.headers, ...(request.method === 'POST' ? { body: Buffer.concat(chunks) } : {}) }));
    response.writeHead(answer.status, Object.fromEntries(answer.headers)).end(await answer.text()); return;
  }
  const [, name, file] = url.pathname.split('/');
  if (file === 'app.js') response.writeHead(200, { 'content-type': 'text/javascript' }).end(bundles[name]);
  // Plain HTML also runs under the strictest policy there is; the frameworks add styles of their own.
  else response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...(['html', 'island'].includes(name) ? { 'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'" } : {}) }).end(`<!doctype html><html lang="ar"><body><div id="app"></div><script type="module" src="/${name}/app.js"></script></body></html>`);
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
site = `http://127.0.0.1:${server.address().port}`;
route = checkoutRoute(payments, { url: `${site}/api/checkout`, order: (id) => orders.get(id), save: (id, change) => orders.set(id, { ...orders.get(id), ...change }), resultUrl: (id) => `${site}/${id}/`,
  deliver: (id, chosen) => { orders.set(id, { ...orders.get(id), amount: 24900 + (chosen === 'express' ? 2000 : 0), delivery: { ...delivery, chosen } }); } });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox', '--no-proxy-server'] });
let failed = 0;
for (const name of Object.keys(apps)) {
  const page = await browser.newPage();
  const problems = []; page.on('pageerror', (error) => problems.push(error.message)); page.on('console', (message) => { if (/Content Security Policy/.test(message.text()) && !/favicon/.test(message.text())) problems.push(message.text()); });
  const heard = (phase) => page.waitForFunction((wanted) => document.getElementById('heard')?.textContent === wanted, { timeout: 8000 }, phase);
  try {
    // Pressed by its words, wherever it is: in a shadow root or in the page.
    const press = async (words) => {
      const button = await page.waitForFunction((wanted) => [...(document.querySelector('fr-island')?.shadowRoot ?? document).querySelectorAll('button')].find((one) => one.textContent.includes(wanted) && !one.closest('[inert]')), { timeout: 8000 }, words);
      await new Promise((done) => { setTimeout(done, 700); }); await button.asElement().click();
    };
    await page.goto(`${site}/${name}/`);
    if (name === 'island' || name === 'motion') {
      await press('Check out'); await press('Express');
      const leaving = page.waitForNavigation(); await press('Card'); await leaving;
      assert.equal(orders.get(name).amount, 26900, 'the shop put the delivery on the order');
    } else { await heard('ready'); await Promise.all([page.waitForNavigation(), page.click('fr-checkout >>> button.pay')]); }
    await Promise.all([page.waitForNavigation(), page.click('form button:not(.soft)')]);
    if (name === 'motion') await page.waitForSelector('::-p-text(Paid. Thank you.)', { timeout: 8000 }); else await heard('paid'); assert.deepEqual(problems, []); assert.equal(orders.get(name).status, 'paid');
    console.log(`✓ ${name}: shown, paid, and told its page`);
  } catch (error) { failed = 1; console.log(`✗ ${name}: ${error.message} ${problems.join('; ')}`); }
  await page.close();
}
await browser.close(); server.close(); server.closeAllConnections(); await simulator.close();
process.exit(failed);
