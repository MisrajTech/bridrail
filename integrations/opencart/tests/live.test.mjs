// The extension in a real OpenCart, uploaded, installed and used over HTTP, against the real gateway.
//   OC_ROOT=/path/to/opencart OC_DB='{"host":"127.0.0.1","port":3306,"user":"…","password":"…","name":"…"}' node opencart/tests/live.test.mjs
// OC_ROOT is a throwaway installation with OpenCart's sample products, HTTP_SERVER http://127.0.0.1:48010/, admin / lab-password.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, openAsBlob, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { startTestGateway } from '../../testing/gateway.mjs';
import { checks, php, phpServer, visitor } from '../../testing/shop.mjs';

const root = process.env.OC_ROOT;
if (!root) { console.log('skipped: set OC_ROOT and OC_DB to an OpenCart'); process.exit(0); }
const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const { same, total } = checks();
const gateway = await startTestGateway({ provider: 'moyasar' });
const sql = async (query) => php(here('sql.php'), [query]);
const base = `http://127.0.0.1:48010`;
const folder = mkdtempSync(`${tmpdir()}/oc-`);
let server;
try {
  server = await phpServer(root, { env: { LAB_PORT: '48010' } });
  const admin = visitor();
  const shop = visitor();
  const text = async (who, path, body) => { const answer = await who(`${base}/${path}`, body ? { method: 'POST', body: body instanceof FormData ? body : new URLSearchParams(body) } : {}); return { status: answer.status, location: answer.headers.get('location'), body: await answer.text() }; };
  const json = async (...args) => { const answer = await text(...args); try { return JSON.parse(answer.body); } catch { throw new Error(`${args[1]} ${answer.status}: ${answer.body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 400)}`); } };

  // The package a merchant uploads.
  const zip = `${folder}/bridrail.ocmod.zip`;
  same(spawnSync('sh', [here('../build.sh'), zip]).status, 0, 'the package is built');
  const login = /login_token=(\w+)/.exec((await text(admin, 'admin/index.php?route=common/login')).body)[1];
  const signed = await json(admin, `admin/index.php?route=common/login.login&login_token=${login}`, { username: 'admin', password: 'lab-password' });
  const token = /user_token=(\w+)/.exec(signed.redirect)[1];
  const manage = (route, body) => json(admin, `admin/index.php?route=${route}&user_token=${token}`, body);
  await sql("DELETE FROM oc_extension_install WHERE code = 'bridrail'");
  await sql("DELETE FROM oc_extension WHERE extension = 'bridrail'");
  await sql("DELETE FROM oc_extension_path WHERE path LIKE 'bridrail%'");
  rmSync(`${root}/extension/bridrail`, { recursive: true, force: true });
  rmSync(`${root}/system/storage/marketplace/bridrail.ocmod.zip`, { force: true });
  const upload = new FormData();
  upload.set('file', await openAsBlob(zip), 'bridrail.ocmod.zip');
  same(Object.keys(await manage('marketplace/installer.upload', upload)), ['success'], 'uploaded');
  const [{ id: install }] = await sql("SELECT extension_install_id AS id FROM oc_extension_install WHERE code = 'bridrail'");
  let step = await manage(`marketplace/installer.install&extension_install_id=${install}`, {});
  while (step.next) step = await json(admin, step.next.replaceAll('&amp;', '&').replace(`${base}/`, ''), {});
  same(Boolean(step.success), true, `unpacked ${JSON.stringify(step)}`);
  same(Boolean((await manage('extension/payment.install&extension=bridrail&code=bridrail', {})).success), true, 'installed');
  const prefix = `OC${Date.now().toString(36)}-`;
  const settings = { payment_bridrail_url: gateway.url, payment_bridrail_key: gateway.key, payment_bridrail_secret: gateway.secret, payment_bridrail_prefix: prefix, payment_bridrail_provider: '', payment_bridrail_paid_status_id: 2, payment_bridrail_refunded_status_id: 11, payment_bridrail_geo_zone_id: 0, payment_bridrail_status: 1, payment_bridrail_sort_order: 1 };
  same(Boolean((await manage('extension/bridrail/payment/bridrail.save', { ...settings, payment_bridrail_paid_status_id: 1 })).error), true, 'Pending cannot mean paid');
  same(Boolean((await manage('extension/bridrail/payment/bridrail.save', settings)).success), true, 'saved');
  const page = (await text(admin, `admin/index.php?route=extension/bridrail/payment/bridrail&user_token=${token}`)).body;
  same([page.includes(gateway.key), page.includes(gateway.secret), page.includes('bridrail.webhook')], [false, false, true], 'the settings page never shows a secret');
  await gateway.control('forward', { url: `${base}/index.php?route=extension/bridrail/payment/bridrail.webhook` });
  await sql("DELETE FROM oc_currency WHERE code IN ('SAR', 'KWD')");
  await sql("INSERT INTO oc_currency SET title='Saudi Riyal', code='SAR', symbol_left='', symbol_right=' SAR', decimal_place=2, value=3.75, status=1, date_modified=NOW()");
  await sql("INSERT INTO oc_currency SET title='Kuwaiti Dinar', code='KWD', symbol_left='', symbol_right=' KWD', decimal_place=3, value=0.3071, status=1, date_modified=NOW()");
  rmSync(`${root}/system/storage/cache`, { recursive: true, force: true });
  spawnSync('mkdir', ['-p', `${root}/system/storage/cache`]);

  /** A guest fills a cart, chooses this way to pay and stands before the button. */
  const checkout = async (who, currency) => {
    const go = (route, body) => json(who, `index.php?route=${route}&language=en-gb`, body);
    await text(who, 'index.php?route=common/home');
    await json(who, 'index.php?route=common/currency.save&language=en-gb', { code: currency, redirect: '' }).catch(() => undefined);
    await go('checkout/cart.add', { product_id: 43, quantity: 1 });
    const registered = await go('checkout/register.save', { account: 0, customer_group_id: 1, firstname: 'Noura', lastname: 'S', email: 'noura@example.com', telephone: '0501234567', payment_company: '', payment_address_1: 'King Fahd Road', payment_address_2: '', payment_city: 'Riyadh', payment_postcode: '12271', payment_country_id: 184, payment_zone_id: 2879, address_match: 1, agree: 1, newsletter: 0, password: '' });
    if (registered.error) throw new Error(JSON.stringify(registered.error));
    const { payment_methods: offered } = await go('checkout/payment_method.getMethods');
    same(offered?.bridrail?.option.bridrail.code, 'bridrail.bridrail', `offered ${JSON.stringify(offered)}`);
    await go('checkout/payment_method.save', { payment_method: 'bridrail.bridrail', agree: 1 });
    same((await text(who, 'index.php?route=checkout/confirm.confirm&language=en-gb')).body.includes('bridrail.confirm'), true, 'the button');
    const [{ id }] = await sql('SELECT MAX(order_id) AS id FROM oc_order');
    return { id: Number(id), press: () => go('extension/bridrail/payment/bridrail.confirm', {}) };
  };
  const look = async (id) => {
    const [order] = await sql(`SELECT order_status_id AS status, total, currency_code AS currency FROM oc_order WHERE order_id = ${id}`);
    const [ledger] = await sql(`SELECT data FROM oc_bridrail_ledger WHERE order_id = ${id}`);
    const history = await sql(`SELECT order_status_id AS status, comment FROM oc_order_history WHERE order_id = ${id} ORDER BY order_history_id`);
    const { attempts, refunds } = JSON.parse(ledger?.data ?? '{"attempts":[],"refunds":[]}');
    return { status: Number(order.status), attempts: attempts.map(({ status }) => status), refunds: refunds.map(({ status }) => status), history, amount: attempts[0]?.amount };
  };
  const until = async (id, status) => { for (let tries = 0; tries < 50; tries += 1) { if ((await look(id)).status === status) return; await new Promise((done) => { setTimeout(done, 100); }); } };
  const [{ quantity: before }] = await sql('SELECT quantity FROM oc_product WHERE product_id = 43');

  const order = await checkout(shop, 'SAR');
  await gateway.control('reset');
  const started = await order.press();
  same(started.redirect?.includes('/page/'), true, `to the provider ${JSON.stringify(started)}`);
  same((await order.press()).redirect, started.redirect, 'pressing again leads to the same page');
  const { calls } = await gateway.control('calls');
  const creates = calls.filter(({ route }) => route === 'create');
  same(creates.length, 1, 'one payment');
  const { body: sent } = creates[0];
  same([sent.currency, sent.reference, sent.customer.phone, sent.amount % 100 === 0 || sent.amount > 0], ['SAR', `${prefix}${order.id}`, '+966501234567', true], 'what the provider is told');
  const [{ expected }] = await sql(`SELECT ROUND(total * currency_value, 2) * 100 AS expected FROM oc_order WHERE order_id = ${order.id}`);
  same(sent.amount, Math.round(Number(expected)), 'the amount is the order\'s');
  // Declined, tried again, paid. The provider's own webhook tells the shop.
  await gateway.control('customer', { url: started.redirect, do: 'declined' });
  const back = new URL(sent.returnUrl);
  same((await text(shop, `${back.pathname.slice(1)}${back.search}`)).body.includes('Nothing was taken'), true, 'declined, and said so');
  same((await look(order.id)).status, 0, 'a declined order writes to nobody');
  same((await text(shop, `${back.pathname.slice(1)}${back.search.replace(/token=\w{4}/, 'token=0000')}`)).status, 404, 'nobody else can look');
  const retry = await order.press();
  same(retry.redirect === started.redirect, false, 'a new page');
  await gateway.control('customer', { url: retry.redirect });
  await until(order.id, 2);
  let state = await look(order.id);
  same([state.status, state.attempts], [2, ['closed', 'paid']], 'paid and being prepared');
  const [{ quantity: after }] = await sql('SELECT quantity FROM oc_product WHERE product_id = 43');
  same(Number(before) - Number(after), 1, 'the stock moved once');
  const thanks = await text(shop, `${back.pathname.slice(1)}${back.search}`);
  same([thanks.status, thanks.location.includes('checkout/success')], [302, true], 'thank you');
  same((await look(order.id)).history.filter(({ status }) => Number(status) === 2).length, 1, 'once');
  const event = { id: 'evt-oc', type: 'payment.succeeded', provider: 'moyasar', payment: { id: 'moyasar:x', reference: `${prefix}${order.id}` } };
  same((await gateway.control('event', { event, forged: true })).status, 401, 'a forged webhook');
  same((await gateway.control('event', { event, old: true })).status, 401, 'an old one');

  // Refunds from the order page.
  const change = (id, body) => manage(`extension/bridrail/payment/bridrail.change&order_id=${id}`, body);
  same((await text(admin, `admin/index.php?route=sale/order.info&order_id=${order.id}&user_token=${token}`)).body.includes('bridrail-amount'), true, 'the tab on the order');
  same(Boolean((await change(order.id, { change: 'refund', amount: '10.00', reason: 'damaged' })).success), true, 'a part');
  await gateway.control('fault', { route: 'refund', mode: 'answer-lost' });
  same((await change(order.id, { change: 'refund', amount: '20.00' })).error?.includes('did not answer'), true, 'no answer');
  same(Boolean((await change(order.id, { change: 'refund', amount: '20.00' })).success), true, 'the same again');
  same((await look(order.id)).refunds, ['succeeded', 'succeeded'], 'two refunds, not three, whether the repeat or the webhook was faster');
  const rest = ((sent.amount - 3000) / 100).toFixed(2);
  same(Boolean((await change(order.id, { change: 'refund', amount: rest })).success), true, 'the rest');
  same((await look(order.id)).status, 11, 'refunded');
  const [{ quantity: returned }] = await sql('SELECT quantity FROM oc_product WHERE product_id = 43');
  same(Number(returned), Number(before), 'and the stock is back');
  same((await text(visitor(), `admin/index.php?route=extension/bridrail/payment/bridrail.change&order_id=${order.id}`, { change: 'refund', amount: '1' })).body.includes('success'), false, 'not without signing in');

  // Three decimals, no answer, and a shop that does not sell twice.
  const other = visitor();
  const doubtful = await checkout(other, 'KWD');
  await gateway.control('fault', { route: 'create', mode: 'ambiguous', provider: 'moyasar' });
  const unsure = await doubtful.press();
  same(unsure.redirect.includes('bridrail.back'), true, 'to the page that says: do not pay again');
  const [{ expected: fils }] = await sql(`SELECT ROUND(total * currency_value, 3) * 1000 AS expected FROM oc_order WHERE order_id = ${doubtful.id}`);
  state = await look(doubtful.id);
  same([state.status, state.attempts, state.amount], [1, ['lost'], Math.round(Number(fils))], 'pending, and in fils');
  await gateway.control('reset');
  await doubtful.press();
  same((await gateway.control('calls')).changes, 0, 'no second payment');
  const say = new URL(unsure.redirect);
  same((await text(other, `${say.pathname.slice(1)}${say.search}`)).body.includes('do not pay again'), true, 'it says so');
  same((await change(doubtful.id, { change: 'release' })).success, 'Closed: 1. The customer may pay again.', 'a person has looked');

  // Nobody comes back, and no webhook arrives: the timer asks.
  const quiet = visitor();
  const third = await checkout(quiet, 'SAR');
  await gateway.control('forward', { url: undefined });
  const open = await third.press();
  await gateway.control('customer', { url: open.redirect });
  const timer = /bridrail\.settle&amp;token=(\w+)|bridrail\.settle&token=(\w+)/.exec((await text(admin, `admin/index.php?route=extension/bridrail/payment/bridrail&user_token=${token}`)).body);
  same((await json(quiet, `index.php?route=extension/bridrail/payment/bridrail.settle&token=${timer[1] ?? timer[2]}`)).settled > 0, true, 'the timer runs');
  same((await look(third.id)).status, 2, 'and finds it');
  same((await text(quiet, 'index.php?route=extension/bridrail/payment/bridrail.settle&token=x')).status, 404, 'but not for everybody');
  console.log(`ok: ${total()} checks, OpenCart ${/define\('VERSION', '([\d.]+)'/.exec(await (await import('node:fs/promises')).readFile(`${root}/index.php`, 'utf8'))?.[1]}`);
} catch (error) {
  console.error('FAILED:', error.message, error.stack?.split('\n').find((line) => line.includes('live.test.mjs')) ?? '', '\n', server?.log().split('\n').filter((line) => /Fatal|Uncaught|Warning/.test(line)).slice(-4).join('\n'));
  process.exitCode = 1;
} finally {
  server?.stop();
  rmSync(folder, { recursive: true, force: true });
  await gateway.close();
}
