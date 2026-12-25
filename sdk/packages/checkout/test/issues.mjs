// The problems of the first candidate that only a browser can show, by their number in the list of issues: what a screen
// reader is told, where the keyboard goes, and what React does with another order.
//   npm install --no-save --prefix <directory> puppeteer-core
//   npm run build && TOOLS=<directory> node test/issues.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { open, serve } from './engine.mjs';

const file = (path) => fileURLToPath(new URL(path, import.meta.url));
const app = `
import '${file('../dist/index.js')}'; import '${file('../dist/panel.js')}'; import '${file('../dist/island.js')}'; import '${file('../dist/templates.js')}';
import { createElement } from 'react'; import { createRoot } from 'react-dom/client'; import { flushSync } from 'react-dom';
import { useCheckout } from '${file('../dist/react.js')}';
import { tokens } from '${file('../dist/theme.js')}';
const session = (id) => ({ order: { id, amount: 24900, currency: 'SAR' }, status: 'open', methods: [{ id: 'card', includes: [], fields: { form: 'test', settings: {} } }], testMode: true });
// A shop whose provider takes the card at once, so the customer stays on the page.
window.fetch = async (url) => Response.json(String(url).includes('/pay') ? { status: 'paid' } : session(new URL(url, location.href).searchParams.get('order')));
Object.assign(window, { tokens, root: createRoot(document.getElementById('react')), flushSync, Orders: ({ order }) => createElement('p', { id: 'order' }, useCheckout({ order }).state.session?.order.id ?? '-'), createElement });
window.ready = true;`;
const { outputFiles: [bundle] } = await build({ stdin: { contents: app, resolveDir: file('..'), loader: 'js' }, bundle: true, write: false, outdir: '/out', format: 'esm', target: 'es2022', define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'error' });
const html = (lang) => `<!doctype html><html lang="${lang}"><title>x</title><body><button id="before">before</button><main></main><div id="react"></div><script type="module" src="/app.js"></script></body></html>`;
const site = await serve({ '/en': html('en'), '/ar': html('ar'), '/app.js': bundle.text });
const page = await open();
let failed = 0;
async function check(name, work) {
  try { await work(); console.log(`ok   ${name}`); } catch (error) { failed += 1; console.log(`FAIL ${name}\n     ${error.message.split('\n').slice(0, 6).join('\n     ')}`); }
}
const go = async (lang) => { await page.goto(`${site.url}/${lang}`); await page.evaluate(async () => { while (!window.ready) await new Promise((done) => { setTimeout(done, 10); }); }); };
const show = (markup) => page.evaluate(async (inner) => { document.querySelector('main').innerHTML = inner; await new Promise((done) => { setTimeout(done, 300); }); }, markup);

await go('ar');
await check('B22: a panel on an Arabic page has an Arabic name, and one with a name of its own keeps it', async () => {
  await show('<fr-panel placement="sheet" open><p>x</p></fr-panel><fr-panel placement="side" label="Basket"><p>x</p></fr-panel>');
  const names = await page.evaluate(() => [...document.querySelectorAll('fr-panel')].map((panel) => { const dialog = panel.shadowRoot.querySelector('dialog'); return [dialog.getAttribute('aria-label'), dialog.querySelector('button').getAttribute('aria-label')]; }));
  assert.deepEqual(names, [['إتمام الطلب', 'إغلاق'], ['Basket', 'إغلاق']]);
});
await go('en');
await check('B22: and so has a panel around an Arabic checkout on an English page', async () => {
  await show('<fr-panel placement="sheet" open><fr-checkout order="1" locale="ar"></fr-checkout></fr-panel><fr-panel placement="sheet"><p>x</p></fr-panel>');
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('fr-panel')].map((panel) => { const dialog = panel.shadowRoot.querySelector('dialog'); return [dialog.getAttribute('aria-label'), dialog.lang]; })), [['إتمام الطلب', 'ar'], ['Check out', 'en']]);
});
await check('B22: every element says which language it speaks, and follows a change of the page', async () => {
  const tags = ['fr-checkout', 'fr-island', 'fr-template', 'fr-price'];
  await show(tags.map((tag) => `<${tag} order="1" amount="100" locale="ar"></${tag}>`).join('') + '<section><fr-checkout order="2"></fr-checkout><fr-checkout order="3" lang="ar"></fr-checkout></section>');
  const said = () => page.evaluate(() => [...document.querySelectorAll('main fr-checkout,main fr-island,main fr-template,main fr-price')].map((node) => `${node.lang} ${node.dir}`));
  assert.deepEqual(await said(), [...tags.map(() => 'ar rtl'), 'en ltr', 'ar rtl']);
  await page.evaluate(async () => { document.querySelector('section').lang = 'ar'; for (const node of document.querySelectorAll('section fr-checkout')) node.redraw(); });
  assert.deepEqual((await said()).slice(-2), ['ar rtl', 'ar rtl'], 'its own mark is not taken for the page\'s');
});
for (const [tag, says] of [['fr-checkout', 'Paid'], ['fr-island', 'Paid'], ['fr-adaptive', 'Paid']]) await check(`B22: after paying with the keyboard in ${tag}, the keyboard is at what happened`, async () => {
  await show(`<${tag} order="${tag}" locale="en"></${tag}>`);
  const at = await page.evaluate(async (name) => {
    const host = document.querySelector(name);
    // The provider's form, as far as it matters here: it is there, and gives a token.
    host.checkout.useCard({ check: () => true, token: async () => 'tok_12345678' });
    const deep = () => { let node = document.activeElement; while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement; return node; };
    const buttons = (root) => [...root.querySelectorAll('*')].flatMap((node) => [...(node.shadowRoot ? buttons(node.shadowRoot) : []), ...(node.matches('button') && node.getClientRects().length > 0 && !node.closest('[inert]') && !node.disabled ? [node] : [])]);
    const [button] = buttons(host.shadowRoot).slice(-1);
    button.focus();
    const began = deep() === button;
    await host.checkout.pay('tok_12345678');
    await new Promise((done) => { setTimeout(done, 400); });
    const now = deep();
    return { began, phase: host.checkout.state.phase, tag: now?.tagName, inside: host.contains(document.activeElement), says: now?.textContent ?? '' };
  }, tag);
  assert.deepEqual([at.began, at.phase, at.inside], [true, 'paid', true], JSON.stringify(at));
  assert.ok(at.says.includes(says), JSON.stringify(at));
});
await check('B22: whoever was somewhere else is left there', async () => {
  await show('<fr-checkout order="elsewhere" locale="en"></fr-checkout>');
  assert.equal(await page.evaluate(async () => { document.getElementById('before').focus(); await document.querySelector('fr-checkout').checkout.pay('tok_12345678'); await new Promise((done) => { setTimeout(done, 200); }); return document.activeElement.id; }), 'before');
});
await check('R7: another order is another checkout in React', async () => {
  const seen = await page.evaluate(async () => {
    const at = []; for (const order of ['A-1', 'B-2']) { flushSync(() => root.render(createElement(Orders, { order }))); await new Promise((done) => { setTimeout(done, 100); }); at.push(document.getElementById('order').textContent); }
    return at;
  });
  assert.deepEqual(seen, ['A-1', 'B-2']);
});
await check('B15: in a browser every colour of CSS can be read', async () => {
  const made = await page.evaluate(() => ['gold', 'lightyellow', 'midnightblue', 'hwb(60 0% 0%)', 'oklch(0.97 0.2 110)'].map((accent) => tokens({ accent })['--fr-on-accent']));
  assert.deepEqual(made, ['#111111', '#111111', '#ffffff', '#111111', '#111111']);
});
const wrong = await page.problems();
if (wrong.length) { failed += 1; console.log('FAIL errors on the page:', wrong); }
await page.close(); site.close();
if (failed) process.exitCode = 1;
