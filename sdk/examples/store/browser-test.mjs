// Buys in a real browser, once for each provider. The shop is built once; only its environment changes.
//   npm run build && node browser-test.mjs            needs Chrome and `npm install --no-save puppeteer-core`
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

const { default: puppeteer } = await import(process.env.PUPPETEER ?? 'puppeteer-core');
const [PORT, SIMULATOR_PORT] = [3100, 4700];
const site = `http://127.0.0.1:${PORT}`;
const shots = process.env.SHOTS;
const keys = {
  moyasar: { MOYASAR_SECRET_KEY: 'sk_test_practice', MOYASAR_WEBHOOK_SECRET: 'practice-token' }, tap: { TAP_SECRET_KEY: 'sk_test_practice' },
  clickpay: { CLICKPAY_SERVER_KEY: 'SKEYpractice', CLICKPAY_PROFILE_ID: '70303' }, paytabs: { PAYTABS_SERVER_KEY: 'SKEYpractice', PAYTABS_PROFILE_ID: '70303', PAYTABS_REGION: 'SA' },
  paylink: { PAYLINK_SECRET_KEY: 'practice', PAYLINK_API_ID: 'APP_ID_1', PAYLINK_WEBHOOK_SECRET: 'practice-token' }, tabby: { TABBY_SECRET_KEY: 'sk_test_practice', TABBY_MERCHANT_CODE: 'practice', TABBY_REGION: 'SA', TABBY_WEBHOOK_SECRET: 'practice-token' },
};
/** The compiled shop, as one number: the same for every run. */
function fingerprint(directory) {
  const hash = createHash('sha256');
  const add = (path) => { for (const name of readdirSync(path).sort()) { const file = join(path, name); if (name === 'cache' || name === 'trace') continue; if (statSync(file).isDirectory()) add(file); else hash.update(name).update(readFileSync(file)); } };
  add(directory);
  return hash.digest('hex').slice(0, 16);
}
async function runShop(providers) {
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', PUBLIC_URL: site, PAYMENT_SIMULATOR: `http://127.0.0.1:${SIMULATOR_PORT}`, STAFF_PASSWORD: 'practice-staff', CRON_SECRET: 'practice-cron', PAYMENT_PROVIDER: providers.join(','), ...Object.assign({}, ...providers.map((id) => keys[id])) };
  rmSync('.data', { recursive: true, force: true });
  const log = [];
  const children = [spawn('node', ['simulator.mjs'], { env }), spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', String(PORT), '-H', '127.0.0.1'], { env })];
  for (const child of children) for (const out of [child.stdout, child.stderr]) out.on('data', (text) => log.push(String(text)));
  for (let i = 0; i < 100; i++) { if (await fetch(`${site}/en`).then(({ ok }) => ok, () => false)) break; await new Promise((done) => setTimeout(done, 100)); }
  return { log, stop: async () => { await Promise.all(children.map((child) => new Promise((done) => { child.once('exit', done); child.kill(); }))); } };
}
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const phase = (page) => page.evaluate(() => document.querySelector('fr-checkout')?.checkout?.state.phase);
const until = async (page, wanted) => { for (let i = 0; i < 150; i++) { const now = await phase(page).catch(() => undefined); if (now === wanted) return; await pause(100); } assert.fail(`waited for "${wanted}", the checkout is "${await phase(page)}"`); };

async function buy(page, lang, { method, choices, name }) {
  const shot = async (part) => { if (shots) { await pause(700); await page.screenshot({ path: join(shots, `${name}-${part}.png`) }); } };
  await page.goto(`${site}/${lang}`); await shot('home');
  for (const at of [0, 1]) { const buttons = await page.$$('.add'); await buttons[at].click(); await page.waitForFunction((n) => document.querySelector('.cartlink b')?.textContent === String(n), {}, at + 1); }
  await page.click('.cartlink'); await page.waitForSelector('form.who');
  const details = { firstName: 'نورة', lastName: 'القحطاني', phone: '٠٥٠١٢٣٤٥٦٧', email: 'noura@example.com', line1: 'شارع العليا ١٢', city: 'الرياض', postalCode: '12211' };
  for (const [field, value] of Object.entries(details)) await page.type(`form.who input[name=${field}]`, value);
  await shot('cart');
  await page.click('form.who button.button'); await page.waitForSelector('fr-checkout'); await until(page, 'ready');
  const offered = await page.evaluate(() => document.querySelector('fr-checkout').checkout.state.methods.map(({ id }) => id));
  for (const choice of choices) {
    await page.waitForFunction(() => document.querySelector('fr-checkout')?.shadowRoot?.querySelector('fr-pay')?.shadowRoot.querySelector('button:not([hidden])'));
    if (method) await page.click(`fr-checkout >>> input[value=${method}]`);
    await shot(`checkout-${choice}`);
    await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('fr-checkout >>> button.pay')]);
    assert.match(page.url(), new RegExp(`:${SIMULATOR_PORT}/page/`));
    await shot('provider');
    if (choice === 'declined') await page.click('label:has(input[name=outcome][value=insufficient_funds])');
    await page.click(choice === 'left' ? 'button[value=left]' : 'form button:not(.soft)');
    await page.waitForFunction(() => location.pathname.includes('/orders/') && document.querySelector('fr-checkout'));
    await until(page, choice === 'paid' ? 'paid' : 'failed');
    await shot(`after-${choice}`);
  }
  return { offered, id: page.url().match(/orders\/([^?]+)/)[1] };
}

/** From the cart straight to a template. The first time it asks for the address; the second time there is nothing left to say. */
async function quick(page, name) {
  const at = 'fr-template';
  const state = (field) => page.evaluate((at, field) => document.querySelector(at)?.checkout?.state[field], at, field);
  const till = async (field, wanted) => { for (let i = 0; i < 150; i++) { if (await state(field).catch(() => undefined) === wanted) return; await pause(80); } assert.fail(`waited for ${field} "${wanted}", it is "${await state(field)}"`); };
  const shot = async (part) => { if (shots) { await pause(700); await page.screenshot({ path: join(shots, `${name}-quick-${part}.png`) }); } };
  const press = (selector) => page.evaluate((at, selector) => { document.querySelector(at).shadowRoot.querySelector(`.body:not(.gone) ${selector}`).click(); }, at, selector);
  const order = async () => { await page.goto(`${site}/ar`); await (await page.$('.add')).click(); await page.waitForFunction(() => document.querySelector('.cartlink b')?.textContent === '1'); await page.click('.cartlink'); await page.waitForSelector('.quick'); await page.click('.quick'); await page.waitForSelector(at); await till('phase', 'ready'); };
  const pay = async () => { await pause(500); await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), press('.pay')]); await page.click('form button:not(.soft)'); await page.waitForFunction((at) => location.pathname.includes('/orders/') && document.querySelector(at), {}, at); await till('phase', 'paid'); };

  // Somebody the shop has never seen.
  await page.goto(`${site}/ar`); await page.deleteCookie({ name: 'customer', url: site });
  await order(); await shot('button'); await press('.pay'); await shot('new');
  await press('.send'); await till('problem', 'address');
  const details = { firstName: 'نورة', lastName: 'القحطاني', phone: '٠٥٠١٢٣٤٥٦٧', email: 'noura@example.com', line1: 'شارع العليا ١٢', city: 'الرياض', postalCode: '١٢٢١١' };
  for (const [field, value] of Object.entries(details)) await (await page.waitForSelector(`${at} >>> input[name=${field}]`)).type(value);
  await press('.send'); await till('problem', undefined); await till('phase', 'ready');
  const link = page.url();
  // Whoever is sent the link to the order sees the order, and nothing of the customer's.
  const stranger = await fetch(`${site}/api/checkout/session?order=${link.split('/').pop()}`).then((answer) => answer.json());
  assert.deepEqual(stranger.addresses, { chosen: 'p1', options: [] });
  await press('.delivery .face'); await pause(400); await press('.delivery .choice:nth-child(2)'); await till('phase', 'ready');
  const total = (await state('session')).order.amount; await shot('ready');
  await pay(); await shot('paid');

  // They pay, and close the window before the shop hears of it. The sweep finds out.
  await order(); await press('.pay'); await pause(500);
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), press('.pay')]);
  await page.setRequestInterception(true); const block = (request) => { if (request.url().includes('/api/checkout')) void request.abort(); else void request.continue(); }; page.on('request', block);
  await page.click('form button:not(.soft)').catch(() => {}); await pause(300); page.off('request', block); await page.setRequestInterception(false);
  assert.equal((await fetch(`${site}/api/settle`)).status, 404);
  const swept = await (await fetch(`${site}/api/settle`, { headers: { authorization: 'Bearer practice-cron' } })).json();
  assert.ok(Object.keys(swept).length === 0 || Object.values(swept).every((status) => status === 'paid'), JSON.stringify(swept));

  await order();
  const again = await state('session');
  assert.deepEqual([again.addresses.chosen, again.addresses.options.length], ['p1', 1], 'the shop remembers this customer');
  await press('.pay'); await shot('again'); await pay();
  assert.match((await fetch(`${site}/ar`)).headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
  return total;
}

const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox', '--no-proxy-server'] });
const before = fingerprint('.next');
const runs = [['moyasar'], ['tap'], ['clickpay'], ['paytabs'], ['paylink'], ['tabby'], ['moyasar', 'tabby']];
let failed = 0;
for (const providers of runs) {
  const shop = await runShop(providers);
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (error) => problems.push(error.message));
  await page.setViewport({ width: 1280, height: 900 });
  try {
    const both = providers.length > 1;
    const { offered, id } = await buy(page, both ? 'en' : 'ar', { name: providers.join('-'), choices: both ? ['declined', 'paid'] : ['paid'], ...(both ? { method: 'tabby' } : {}) });
    const total = await quick(page, providers.join('-'));
    await page.authenticate({ username: 'staff', password: 'practice-staff' });
    await page.goto(`${site}/staff`);
    let refund = 'not offered by this provider';
    await page.evaluate((id) => [...document.querySelectorAll('.staff tr')].find((row) => row.innerText.includes(id)).querySelector('button').click(), id); await page.waitForFunction(() => document.querySelector('.staff')?.innerText.match(/Refunded|Not returned|Returned/));
    const staff = await page.$eval('.staff table', (table) => table.innerText);
    if (staff.includes('Refunded')) { refund = 'refunded'; await page.goto(`${site}/en/orders/${id}`); await until(page, 'refunded'); }
    if (shots) await page.screenshot({ path: join(shots, `${providers.join('-')}-refunded.png`) });
    assert.equal(refund === 'refunded', !providers.includes('paylink'));
    assert.deepEqual(problems, []);
    console.log(`✓ ${providers.join(' + ')}: offered ${offered.join(', ')}; paid; ${refund}; quick, new and returning: paid ${total / 100}`);
  } catch (error) { failed += 1; console.log(`✗ ${providers.join(' + ')}: ${error.message}\n${shop.log.join('').slice(-1500)}`); if (shots) await page.screenshot({ path: join(shots, `${providers.join('-')}-failed.png`) }); }
  await context.close(); await shop.stop();
}
await browser.close();
const after = fingerprint('.next');
console.log(`The compiled shop before and after: ${before}, ${after}`);
process.exit(failed || before !== after ? 1 : 0);
