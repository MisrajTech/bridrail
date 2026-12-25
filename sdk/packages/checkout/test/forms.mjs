// The card forms of the payment companies in our templates. Moyasar's is the real one, from their package on npm: the
// browser checks its hash, and only their server is pretended. Tap's and Checkout.com's scripts cannot be had without an
// account, so theirs are played by stand-ins that keep to the types they publish.
//   npm install --no-save --prefix <directory> puppeteer-core moyasar-payment-form@2.3.4
//   npm run build && TOOLS=<directory> node test/forms.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Payments } from 'bridrail-fintech';
import { checkoutRoute } from '../dist/server.js';
import { templates } from '../dist/catalog.js';
import { from, open, serve, wait } from './engine.mjs';

const moyasar = dirname(from.resolve('moyasar-payment-form/dist/moyasar.css'));
const TAP = `window.CardSDK = { renderTapCard(id, settings) { const place = document.getElementById(id); if (!place) throw new Error('no place'); window.tap = { settings: JSON.parse(JSON.stringify(settings)) }; place.innerHTML = '<iframe title="Tap" srcdoc="x"></iframe>';
  // As their package does it: both events, every time.
  window.tap.type = (valid, brand) => { if (brand) settings.onBinIdentification({ bin: '484783', card_brand: brand[0], card_scheme: brand[1] }); settings.onValidInput(valid); settings.onInvalidInput(!valid); }; window.tap.answer = settings; return { unmount() { place.replaceChildren(); window.tap.gone = true; } }; }, tokenize() { setTimeout(() => (window.tap.fails ? window.tap.answer.onError({ error: 'x' }) : window.tap.answer.onSuccess({ id: 'tok_tap_12345678' })), 5); } };`;
const FLOW = `window.CheckoutWebComponents = async (settings) => ({ create(name, own) { window.flow = { name, settings: JSON.parse(JSON.stringify(settings)), own: Object.keys(own) }; let valid = false; const self = { isValid: () => valid, isAvailable: async () => !window.unavailable, mount(node) { node.textContent = 'Checkout.com ' + name; }, unmount() { window.flow.gone = true; }, tokenize: async () => ({ type: 'card', data: { token: 'tok_flow_12345678', bin: '45501701' } }) };
  window.flow.type = async (now, found) => { valid = now; if (found) window.flow.said = await own.onCardBinChanged(self, found); own.onChange(self); }; window.flow.wallet = () => own.onTokenized(self, { type: 'applepay', data: { token: 'tok_wallet_12345678', type: 'applepay' } }); (window.flows ??= {})[name] = window.flow; return self; } });`;

// A shop with the real route and the real connectors. The companies' servers are pretended.
const calls = []; let next = {};
const PROVIDERS = {
  moyasar: { secretKey: 'sk_test_x', publishableKey: 'pk_test_AQpxBV31a29qhkhUYFYUFjhwllaDVrxSq5ydVNui' }, tap: { secretKey: 'sk_test_x', publicKey: 'pk_test_x' }, checkout: { secretKey: 'sk_sbox_x', publicKey: 'pk_sbox_x', subdomain: 'abcd', processingChannelId: 'pc_1' },
};
const INVOICE = 'f3b1c1c0-1111-4000-8000-000000000001';
const upstream = async (url, init) => {
  const { host, pathname } = new URL(url); const body = init?.body ? JSON.parse(init.body) : undefined; calls.push({ host, pathname, body });
  if (host === 'api.moyasar.com') return Response.json({ id: INVOICE, status: next.paid ? 'paid' : 'initiated', amount: 24900, currency: 'SAR', url: 'https://checkout.moyasar.com/x', metadata: { reference: '1' }, payments: next.paid ? [{ id: 'p1', status: 'paid', amount: 24900, currency: 'SAR', source: {} }] : [] });
  if (host === 'api.tap.company') return Response.json({ id: 'chg_1', status: next.tap ?? 'CAPTURED', amount: 249, currency: 'SAR', reference: { order: '1' }, response: { message: next.message ?? '' }, transaction: {} });
  return Response.json({ id: 'pay_1', status: next.cko ?? 'Captured', amount: 24900, currency: 'SAR', reference: '1', response_code: next.code, response_summary: next.message });
};
let row; let route;
const setUp = (provider, options = {}) => { row = { amount: 24900, currency: 'SAR', country: 'SA', customer: { firstName: 'Noura', phone: '+966501234567' }, billing: { country: 'SA' } }; next = {}; calls.length = 0; route = checkoutRoute(new Payments({ provider, credentials: PROVIDERS[provider], fetch: upstream, maxRetries: 0 }), { url: `${site.url}/api/checkout`, resultUrl: () => `${site.url}/`, card: 'here', only: 'payment', order: () => structuredClone(row), save: (_, change) => { row = { ...row, attempts: change.attempts, status: change.status }; }, ...options }); };

const CSP = "default-src 'none'; script-src 'self' https://cdn.jsdelivr.net https://tap-sdks.b-cdn.net https://checkout-web-components.checkout.com; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; connect-src 'self' https://api.moyasar.com; img-src data:; frame-src 'self'; font-src data:";
const site = await serve({ '/': '<!doctype html><html lang="en"><title>x</title><body><main></main><script type="module" src="/lab.js"></script></body></html>', '/lab.js': readFileSync(fileURLToPath(new URL('../dist/lab.min.js', import.meta.url))) }, CSP);
const { page, problems, close, name } = await open({ width: 1000, height: 1100 });
const outside = []; let broken = false; let changed = false;
await page.setRequestInterception(true);
page.on('request', async (request) => {
  const { host, pathname } = new URL(request.url()); const js = (body) => request.respond({ status: 200, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body });
  if (request.url().startsWith(`${site.url}/api/`)) { const answer = await route(new Request(request.url(), { method: request.method(), headers: request.headers(), ...(request.postData() ? { body: request.postData() } : {}) })); outside.push({ to: 'shop', body: request.postData() ?? '' }); return request.respond({ status: answer.status, contentType: 'application/json', body: await answer.text() }); }
  if (request.url().startsWith(site.url) || !/^https?:/.test(request.url())) return request.continue();
  outside.push({ to: host, body: request.postData() ?? '', path: pathname });
  if (broken) return request.abort();
  if (host === 'cdn.jsdelivr.net') return request.respond({ status: 200, contentType: pathname.endsWith('.css') ? 'text/css' : 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: readFileSync(join(moyasar, pathname.split('/').at(-1)), 'utf8') + (changed ? '/* somebody added this */' : '') });
  if (host === 'tap-sdks.b-cdn.net') return js(TAP);
  if (host === 'checkout-web-components.checkout.com') return js(FLOW);
  if (host === 'api.moyasar.com') return request.respond({ status: request.method() === 'OPTIONS' ? 204 : 201, contentType: 'application/json', headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: JSON.stringify({ id: 'a1', status: 'initiated', amount: 24900, currency: 'SAR', source: { type: 'creditcard', transaction_url: 'https://bank.example/3ds' } }) });
  return request.respond({ status: 200, contentType: 'text/html', body: `<title>${host}</title>` });
});
const start = async (tag, attributes = {}) => {
  // The last story may still be on its way to the bank.
  await page.goto(site.url).catch(async () => { await wait(200); await page.goto(site.url); }); await problems();
  await page.evaluate(async (tag, attributes) => { const { createCheckout } = await import('/lab.js'); const node = Object.assign(document.createElement(tag), { className: 'story' }); for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value); node.checkout = createCheckout({ order: '1', locale: attributes.locale, waits: [0, 0], platform: { leave: (next) => { window.left = next; }, can: () => true } }); document.querySelector('main').style.width = '390px'; document.querySelector('main').append(node); await node.checkout.load(); node.checkout.select('card');
    const press = (selector) => node.shadowRoot.querySelector(selector)?.click(); if (/one|adaptive/.test(tag)) press('.pay'); if (tag === 'fr-island') { press('.go'); [...node.shadowRoot.querySelectorAll('.view:last-child .row')].at(-1).click(); } }, tag, attributes);
};
const until = async (test, what) => { for (let tries = 0; tries < 300; tries += 1) { if (await page.evaluate(test)) return; await wait(10); } throw new Error(`never: ${what}. ${await page.evaluate(() => JSON.stringify(document.querySelector('.story')?.checkout.state))} ${await problems()}`); };
const pay = () => page.evaluate(() => { const { shadowRoot } = document.querySelector('.story'); (shadowRoot.querySelector('.board~.pay,.send') ?? shadowRoot.querySelector('fr-pay')?.shadowRoot.querySelector('.pay')).click(); });
const phase = (wanted) => until(`document.querySelector('.story').checkout.state.phase === '${wanted}'`, wanted);
const state = () => page.evaluate(() => document.querySelector('.story').checkout.state);
const TAGS = [...templates.map(({ tag }) => tag), 'fr-checkout'];

try {
  // Moyasar: pay opens their form for the invoice that the shop's server made.
  for (const [at, tag] of TAGS.entries()) {
    setUp('moyasar'); outside.length = 0; const locale = at % 2 ? 'ar' : 'en'; await start(tag, { locale }); await pay();
    await until(() => document.querySelectorAll('.story [data-fr-card] input').length >= 4, 'Moyasar\'s fields');
    assert.deepEqual(calls.filter(({ body }) => body).map(({ pathname, body }) => [pathname, body.amount]), [['/v1/invoices', 24900]]);
    const [name, number, date, code] = await page.$$('.story [data-fr-card] input'); await name.type('Noura Ali'); await number.type('4847831234567896'); await date.type('1230'); await code.type('123');
    if (process.env.PICTURES) await (await page.$('.story')).screenshot({ path: join(process.env.PICTURES, `moyasar-${tag}.png`) });
    assert.equal(await page.evaluate(() => { const { shadowRoot } = document.querySelector('.story'); const box = shadowRoot.querySelector('.card-form').getBoundingClientRect(); const form = document.querySelector('.story [data-fr-card]').getBoundingClientRect(); return form.width <= box.width + 1 && form.height > 150; }), true, 'it fits');
    assert.deepEqual(await problems(), []);
    await page.evaluate(() => [...document.querySelectorAll('.story [data-fr-card] button')].at(-1).click());
    for (let tries = 0; tries < 200 && !page.url().includes('bank.example'); tries += 1) await wait(10);
    const sent = outside.find(({ to, body }) => to === 'api.moyasar.com' && body); const body = JSON.parse(sent.body);
    assert.deepEqual([body.invoice_id, body.amount, body.currency, body.source.number.replace(/\s/g, '')], [INVOICE, 24900, 'SAR', '4847831234567896']); assert.match(body.callback_url, /\/return\?order=1/);
    // The number went to them, and to nobody else.
    assert.deepEqual([...new Set(outside.filter(({ body }) => /4847/.test(body)).map(({ to }) => to))], ['api.moyasar.com']); assert.ok(outside.some(({ to }) => to === 'bank.example'), 'and on to the bank');
  }
  console.log(`✓ Moyasar's own form in ${TAGS.length} checkouts, up to the bank's page`);
  changed = true; setUp('moyasar'); await start('fr-bento-pro'); await pay(); await wait(300); assert.equal(await page.evaluate(() => typeof window.Moyasar), 'undefined', 'a script that is not the one we know is not run'); changed = false; await problems();
  console.log('✓ a changed script is refused by the browser');

  // Tap: fields first, then a token.
  for (const tag of [...TAGS, 'fr-island']) {
    setUp('tap'); outside.length = 0; await start(tag, { locale: 'ar' }); await until(() => window.tap, 'Tap');
    const { settings } = await page.evaluate(() => window.tap); assert.deepEqual([settings.publicKey, settings.transaction, settings.interface.locale, settings.interface.direction], ['pk_test_x', { amount: 249, currency: 'SAR' }, 'ar', 'rtl']);
    assert.ok(['light', 'dark'].includes(settings.interface.theme)); if (/control|island/.test(tag)) assert.equal(settings.interface.theme, 'dark', tag);
    await page.evaluate(() => window.tap.type(false, ['VISA', 'MADA'])); assert.deepEqual(await page.evaluate(() => [document.querySelector('.story').cardFields.state.networks, document.querySelector('.story').cardFields.state.ready]), [['mada', 'visa'], false]);
    await pay(); await wait(20); assert.equal(calls.length, 0, 'nothing is sent before Tap says that the card is complete');
    await page.evaluate(() => window.tap.type(true)); await pay(); await phase('paid');
    assert.deepEqual(calls[0].body.source, { id: 'tok_tap_12345678' }); assert.deepEqual(await problems(), []);
  }
  console.log('✓ Tap: a token, a payment');
  setUp('tap'); await start('fr-bento-pro'); await until(() => window.tap, 'Tap'); await page.evaluate(() => { window.tap.type(true); window.tap.fails = true; }); await pay(); await phase('ready'); assert.equal((await state()).problem, 'card'); assert.equal(calls.length, 0);
  setUp('tap'); next = { tap: 'DECLINED', message: 'Insufficient funds' }; await start('fr-bento-pro'); await until(() => window.tap, 'Tap'); await page.evaluate(() => { window.tap.type(true); }); await pay(); await phase('failed'); assert.equal((await state()).problem, 'insufficient_funds'); assert.equal(await page.evaluate(() => window.tap.gone !== true && document.querySelectorAll('.story [data-fr-card]').length === 1), true, 'new fields for the next card');
  console.log('✓ Tap: no token, and a refused card');

  // Checkout.com's Flow, and Apple Pay through it.
  for (const tag of ['fr-fusion-air', 'fr-checkout', 'fr-island']) {
    setUp('checkout'); await start(tag); await until(() => window.flows?.card, 'Flow'); await wait(20); const { settings, own, name } = await page.evaluate(() => (window.flow = window.flows.card));
    assert.deepEqual([name, settings, own.includes('showPayButton')], ['card', { publicKey: 'pk_sbox_x', baseURLPrefix: 'abcd', environment: 'sandbox', locale: 'en', componentOptions: { amount: 24900, currency: 'SAR', processingChannelId: 'pc_1' } }, true]);
    await wait(20); await page.evaluate(() => window.flow.type(true, { bin: '45501701', scheme: 'visa', local_schemes: ['mada'] })); assert.deepEqual(await page.evaluate(() => [document.querySelector('.story').cardFields.state.networks, window.flow.said]), [['mada', 'visa'], { continue: true }], 'and it never stops a card');
    await pay(); await phase('paid'); assert.deepEqual([calls[0].pathname, calls[0].body.source.token], ['/payments', 'tok_flow_12345678']);
  }
  setUp('checkout'); await start('fr-bento-pro'); await page.evaluate(() => document.querySelector('.story').checkout.select('apple_pay')); await until(() => window.flows?.applepay, 'the wallet'); await wait(20); await page.evaluate(() => window.flows.applepay.wallet()); await phase('paid'); assert.equal(calls[0].body.source.token, 'tok_wallet_12345678');
  console.log('✓ Checkout.com: the card, and Apple Pay with its own button');

  // Their script cannot be reached: the customer pays on the provider's page, and is not left standing.
  broken = true; setUp('tap'); next = { tap: 'INITIATED' }; await start('fr-bento-pro'); await until(() => document.querySelector('.story').checkout.state.methods.every(({ fields }) => !fields), 'without fields'); await pay(); await wait(50); assert.deepEqual(calls[0].body.source.id.startsWith('src_'), true); broken = false; await problems();
  console.log(`✓ without their script, their page (${name})`);
} catch (error) { console.log(error.stack); process.exitCode = 1; }
await close(); site.close(); process.exit();
