// Pays an order in a real browser on what test/prove.ts has built: each front, served by the generated Hono server (Next.js by
// itself), with the practice providers. Run `prove.ts fronts` first.
//   TOOLS=<directory with node_modules and puppeteer-core> node test/browser.ts [design] [front]
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const tools = resolve(process.env.TOOLS ?? '.');
const out = resolve(process.env.OUT ?? join(tools, 'made'));
const from = createRequire(join(tools, 'package.json'));
const { default: puppeteer } = await import(pathToFileURL(from.resolve('puppeteer-core')).href);
const { startSimulator } = await import(pathToFileURL(join(tools, 'node_modules/bridrail-fintech/dist/testing/index.js')).href);
const [design = 'own', only] = process.argv.slice(2);
const practice = await startSimulator();
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', args: ['--no-sandbox', '--no-proxy-server'] });
let failed = 0;
let port = 8310;
for (const front of ['next', 'react', 'vue', 'svelte', 'angular', 'html']) {
  const root = join(out, 'fronts', `${design}-${front}-ts`);
  if ((only && only !== front) || !existsSync(root)) continue;
  port += 1;
  const base = `http://localhost:${port}`;
  const place = front === 'next' || front === 'html' ? root : join(root, 'server');
  const env = { PATH: process.env.PATH!, NODE_NO_WARNINGS: '1', PORT: String(port), PUBLIC_URL: base, PAYMENT_PROVIDER: 'moyasar', MOYASAR_SECRET_KEY: 'made-up', PAYMENT_SIMULATOR: practice.url, DATABASE_PATH: join(place, `.data/${port}.db`), PAYMENT_STATE: join(place, `.data/${port}`), NEXT_TELEMETRY_DISABLED: '1' };
  const address = spawnSync(process.execPath, [front === 'next' ? 'lib/demo-order.ts' : 'src/demo-order.ts'], { cwd: place, env, encoding: 'utf8' }).stdout.trim();
  const server = spawn(process.execPath, front === 'next' ? [join(tools, 'node_modules/next/dist/bin/next'), 'dev', '-p', String(port)] : ['src/server.ts'], { cwd: place, env, stdio: 'ignore' });
  const page = await browser.newPage();
  const problems: string[] = [];
  page.on('console', (message: { type(): string; text(): string }) => { if (message.type() === 'error' && !/favicon|Failed to load resource/.test(message.text())) problems.push(message.text().slice(0, 300)); });
  page.on('pageerror', (error: Error) => problems.push(error.message));
  try {
    for (let i = 0; i < 100; i += 1) { if (await fetch(`${base}/api/checkout/session?order=x`).then(() => true, () => false)) break; await new Promise((done) => { setTimeout(done, 200); }); }
    await page.setViewport({ width: 1100, height: 900 });
    await page.goto(`${address}?lang=en`, { waitUntil: 'load', timeout: 60_000 });
    const pay = await page.waitForSelector('>>> button.pay, >>> .confirm, >>> button[type=submit], >>> .go', { visible: true, timeout: 20_000 });
    await new Promise((done) => { setTimeout(done, 900); });
    await page.screenshot({ path: join(out, `${design}-${front}.png`) });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'nothing is wider than the page');
    if (design === 'own') assert.equal(await page.evaluate(() => document.querySelector('fr-panel')?.shadowRoot?.querySelector('dialog')?.open), true, 'the sheet is open');
    await Promise.all([page.waitForNavigation({ timeout: 20_000 }), pay.click()]);
    assert.match(page.url(), new RegExp(`^${practice.url}/page/`));
    // What the payment page would send when the customer pays. Its own look is not what is tested here.
    const paid = await fetch(page.url(), { method: 'POST', body: new URLSearchParams({ do: 'paid' }), redirect: 'manual' });
    await page.goto(paid.headers.get('location')!, { waitUntil: 'load' });
    await page.waitForFunction(() => { const all = (root: Document | ShadowRoot): string => [...root.querySelectorAll('*')].map((node) => (node.shadowRoot ? `${node.shadowRoot.textContent} ${all(node.shadowRoot)}` : '')).join(' '); return /Paid|Thank you|تم الدفع|وصلت دفعتك/.test(all(document)); }, { timeout: 20_000 });
    if (design === 'own') { await page.goto(`${base}/staff/orders?lang=en`, { waitUntil: 'load' }); await page.waitForFunction(() => /not allowed/.test(document.body.innerText), { timeout: 20_000 }); }
    assert.deepEqual(problems, []);
    console.log(`✓ ${design} in ${front}: shown, paid, and the receipt`);
  } catch (error) { failed += 1; console.log(`✗ ${design} in ${front}: ${(error as Error).message} ${problems.join('; ')}`); await page.screenshot({ path: join(out, `${design}-${front}-failed.png`) }).catch(() => {}); }
  await page.close();
  server.kill('SIGTERM');
}
await browser.close();
await practice.close();
process.exit(failed);
