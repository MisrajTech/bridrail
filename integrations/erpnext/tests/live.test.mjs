// The app in a real ERPNext site, against the real gateway with its practice providers.
//   FR_BENCH=/path/to/bench FR_SITE=lab.local node erpnext/tests/live.test.mjs
// The site is a throwaway with frappe, payments, erpnext and bridrail_payments installed.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startTestGateway } from '../../testing/gateway.mjs';
import { checks, freePort, run } from '../../testing/shop.mjs';

const { FR_BENCH: bench, FR_SITE = 'lab.local' } = process.env;
if (!bench) { console.log('skipped: set FR_BENCH and FR_SITE to a site with ERPNext'); process.exit(0); }
const { same, total } = checks();
const gateway = await startTestGateway({ provider: 'moyasar' });
const python = `${bench}/env/bin/python`;
const env = { FR_SITE };
process.chdir(`${bench}/sites`);
const fr = (what, input = {}) => run(python, [fileURLToPath(new URL('fr.py', import.meta.url)), what, JSON.stringify(input)], env);
const port = await freePort();
const server = spawn(python, ['-m', 'frappe.utils.bench_helper', 'frappe', '--site', FR_SITE, 'serve', '--port', String(port), '--noreload'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
let log = '';
for (const out of [server.stdout, server.stderr]) out.on('data', (data) => { log = (log + data).slice(-8000); });
try {
  const base = `http://127.0.0.1:${port}`;
  for (let tries = 0; !await fetch(`${base}/api/method/ping`, { headers: { host: FR_SITE } }).then(({ ok }) => ok, () => false); tries += 1) { if (tries > 100) throw new Error(`The site did not start: ${log}`); await new Promise((done) => { setTimeout(done, 200); }); }
  const prefix = `F${Date.now().toString(36)}-`;
  const setup = (provider = '') => fr('setup', { url: gateway.url, key: gateway.key, secret: gateway.secret, prefix, provider });
  const versions = await setup();
  await gateway.control('forward', { url: `${base}/api/method/bridrail_payments.api.webhook` });
  /** A customer's browser on the site, whatever address the link carries. */
  const visit = async (url, body) => {
    const { pathname, search } = new URL(url, base);
    const answer = await fetch(`${base}${pathname}${search}`, { redirect: 'manual', ...(body ? { method: 'POST', body: new URLSearchParams(body) } : {}) });
    return { status: answer.status, location: answer.headers.get('location'), text: await answer.text() };
  };
  const press = (url, more = {}) => { const { searchParams } = new URL(url, base); return visit('/api/method/bridrail_payments.api.start', { ...Object.fromEntries(searchParams), ...more }); };
  const back = (url) => visit(`/api/method/bridrail_payments.api.back${new URL(url, base).search}`);
  const until = async (name, status) => { for (let tries = 0; tries < 30; tries += 1) { if ((await fr('look', { name })).status === status) return; await new Promise((done) => { setTimeout(done, 200); }); } };

  const first = await fr('request', { amount: 150 });
  same(new URL(first.url).pathname, '/bridrail-pay', 'the link in the mail is ours, and starts nothing');
  await gateway.control('reset');
  const shown = await visit(first.url);
  if (shown.status !== 200) throw new Error(`${shown.status} ${shown.text.replace(/<style[^]*?<\/style>|<script[^]*?<\/script>|<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(-900)}`);
  same([shown.status, shown.text.includes('150.00 SAR'), (await gateway.control('calls')).changes], [200, true, 0], 'opening it asks nobody for a payment');
  same((await visit(first.url.replace('token=', 'token=0'))).text.includes('150.00 SAR'), false, 'nobody else can look');
  const forged = await fr('forge', first);
  same([forged.url, forged.other], [first.url, 'refused'], 'a link for one riyal is the same link, and other documents are refused');

  const sent = await press(first.url, { amount: '1' });
  same([sent.status, sent.location?.includes('/page/')], [302, true], `to the provider ${sent.text.slice(-300)}`);
  same((await gateway.control('calls')).calls.find(({ route }) => route === 'create').body.amount, 15000, 'the amount is the document\'s');
  same((await press(first.url)).location, sent.location, 'pressing again leads to the same page');
  await gateway.control('customer', { url: sent.location, do: 'declined' });
  const again = await back(first.url);
  same((await visit(again.location)).text.includes('declined'), true, 'declined, and said so');
  const second = await press(first.url);
  same(second.location === sent.location, false, 'a new page');
  await gateway.control('customer', { url: second.location });
  await until(first.name, 'Paid');
  let doc = await fr('look', first);
  same([doc.status, doc.outstanding, doc.entries, doc.attempts, doc.kept, doc.linked], ['Paid', 0, [150], ['Closed', 'Paid'], [false, false], [false, true]], 'paid and booked, by the provider\'s own webhook');
  const event = { id: `evt-${prefix}`, type: 'payment.succeeded', provider: 'moyasar', payment: { id: doc.payment, reference: `${prefix}${first.name}`, status: 'succeeded' } };
  same([(await gateway.control('event', { event, forged: true })).status, (await gateway.control('event', { event, old: true })).status], [401, 401], 'forged, and old');
  same((await gateway.control('event', { event })).status, 200, 'a genuine one');
  same(JSON.parse((await gateway.control('event', { event })).body).message, 'duplicate', 'and again');
  await back(first.url);
  same((await fr('look', first)).entries, [150], 'one Payment Entry');
  same((await visit(first.url)).text.includes('Thank you'), true, 'the receipt');

  // Refunds.
  const payment = doc.names[1];
  same((await fr('refund', { payment, amount: '50' })).status, 'Succeeded', 'a part');
  await gateway.control('fault', { route: 'refund', mode: 'answer-lost' });
  same((await fr('refund', { payment, amount: '20' })).status, 'Asking', 'no answer');
  await fr('timer');
  doc = await fr('look', first);
  same([doc.refunds, doc.journals], [['Succeeded', 'Succeeded'], [50, 20]], 'found by the timer, and drafted for the accountant');
  same(await fr('refund', { payment, amount: '20' }).then(() => 'sent', () => 'told'), 'told', 'asking again returns nothing twice');
  let { rows } = await fr('report');
  same([rows[payment][0], rows[payment][2]], ['matched', '70.00'], `the three sides agree ${rows[payment][1]}`);

  // No answer to the payment itself.
  const third = await fr('request', { amount: 300 });
  await gateway.control('fault', { route: 'create', mode: 'answer-lost' });
  same((await visit((await press(third.url)).location)).text.includes('do not pay again'), true, 'it says so');
  await gateway.control('reset');
  await fr('timer');
  same([(await fr('look', third)).attempts, (await gateway.control('calls')).calls.filter(({ route }) => route === 'create').length], [['Open'], 1], 'the same question again, and one attempt');
  const fourth = await fr('request', { amount: 400 });
  await gateway.control('fault', { route: 'create', mode: 'ambiguous', provider: 'moyasar' });
  await press(fourth.url);
  doc = await fr('look', fourth);
  await gateway.control('reset');
  await press(fourth.url);
  same([doc.attempts, (await gateway.control('calls')).changes], [['Lost'], 0], 'nobody knows, and nothing new is started');
  ({ rows } = await fr('report', { only_problems: 1 }));
  same([rows[doc.names[0]][0], rows[payment]], ['unresolved', undefined], 'the report shows it, and only what needs a look');
  await fr('release', { payment: doc.names[0] });
  same((await press(fourth.url)).location.includes('/page/'), true, 'a person has looked');
  // Two days later the key is forgotten, and is not used again.
  const fifth = await fr('request', { amount: 500 });
  await gateway.control('fault', { route: 'create', mode: 'never-arrived' });
  await press(fifth.url);
  await fr('age', { payment: (await fr('look', fifth)).names[0] });
  await gateway.control('reset');
  await fr('timer');
  same([(await fr('look', fifth)).attempts, (await gateway.control('calls')).calls.filter(({ route, body }) => route === 'create' && body.amount === 50000).length], [['Lost'], 0], 'nothing is sent any more');
  console.log(`ok: ${total()} checks, ERPNext ${versions.erpnext}, Frappe ${versions.frappe}`);
} catch (error) {
  console.error('FAILED:', error.message, '\n', log.split('\n').filter((line) => /Error|error/.test(line)).slice(-6).join('\n'));
  process.exitCode = 1;
} finally {
  try { process.kill(-server.pid, 'SIGTERM'); } catch { /* already gone */ }
  await gateway.close();
}
