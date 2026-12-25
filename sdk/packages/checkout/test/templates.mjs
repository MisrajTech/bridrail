// Every story of every template in a real browser: light and dark, new and returning, English and Arabic, on a narrow
// phone, through every outcome; then every width from a small phone to a desktop, every currency of the Gulf, and every
// placement. Each picture is checked for touch targets, for what runs out of its box, and for what it says; the stories
// also with axe. `PICTURES=<directory>` keeps the pictures.
//   npm install --no-save --prefix <directory> axe-core puppeteer-core
//   npm run build && TOOLS=<directory> [ENGINE=webkit] node test/templates.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { templates } from '../dist/catalog.js';
import { from, open, serve, wait } from './engine.mjs';

const site = await serve({ '/': '<!doctype html><html lang="en"><title>x</title><meta name="viewport" content="width=device-width"><body><main></main><script type="module" src="/lab.js"></script></body></html>', '/lab.js': readFileSync(fileURLToPath(new URL('../dist/lab.min.js', import.meta.url))), '/axe.js': readFileSync(from.resolve('axe-core/axe.min.js')) });
const page = await open();
const began = Date.now();
await page.goto(site.url);
await page.evaluate(() => { document.body.style.margin = '0'; return new Promise((done, no) => { document.head.append(Object.assign(document.createElement('script'), { src: '/axe.js', onload: () => done(), onerror: no })); }); });
let checked = 0;

/** What a picture must keep, whatever it shows. */
async function check(story, whole = true) {
  const wrong = await page.evaluate(async (whole) => {
    const host = document.querySelector('.story');
    // What moves is let arrive first.
    for (const one of host.shadowRoot.getAnimations()) if (one.effect.getComputedTiming().endTime !== Infinity) one.finish();
    await new Promise((done) => { setTimeout(done, 0); });
    const { violations } = whole ? await window.axe.run(host, { rules: { region: { enabled: false } } }) : { violations: [] };
    const found = violations.flatMap(({ id, nodes }) => nodes.map((node) => `${id}: ${node.html.slice(0, 120)} ${node.any[0]?.message ?? ''}`));
    for (const node of host.shadowRoot.querySelectorAll('button,input')) { const { width, height } = node.getBoundingClientRect(); if (height < 43.9 || width < 43.9) found.push(`small target: ${node.outerHTML.slice(0, 80)} ${width}x${height}`); }
    for (const node of host.shadowRoot.querySelectorAll('.stage *')) if (node.textContent.trim() && node.scrollWidth > node.clientWidth + 1 && node.clientWidth > 1 && getComputedStyle(node).display !== 'inline' && !(node instanceof SVGElement) && !node.closest('.told')) found.push(`too wide: ${node.className} ${node.scrollWidth}>${node.clientWidth}`);
    const main = document.querySelector('main'); if (main.scrollWidth > main.clientWidth + 0.5) found.push('the page scrolls sideways');
    const words = host.shadowRoot.querySelector('.stage').textContent;
    if (/undefined|NaN|\{\w+\}|\[object/.test(words)) found.push(`says ${words}`);
    return found;
  }, whole);
  wrong.push(...await page.problems());
  for (const one of wrong) console.log(`✗ ${story}: ${one}`);
  assert.equal(wrong.length, 0, story);
  if (process.env.PICTURES) await page.picture(join(process.env.PICTURES, `${story.replaceAll(' ', '-')}.png`));
  checked += 1;
}
const start = (tag, attributes, options, width = 320) => page.evaluate(async (tag, attributes, options, width) => {
  const { demoCheckout } = await import('/lab.js');
  document.querySelector('.story')?.remove();
  const node = Object.assign(document.createElement(tag), { className: 'story' });
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.checkout = demoCheckout({ pace: 1, ...options });
  const main = document.querySelector('main'); main.style.width = `${width}px`; main.append(node);
  await node.checkout.load();
}, tag, attributes, options, width);
const press = (selector) => page.evaluate((selector) => { const node = document.querySelector('.story').shadowRoot.querySelector(`.body:not(.gone) :is(${selector})`); if (!node) throw new Error(`no ${selector}`); node.click(); }, selector);
const read = (selector) => page.evaluate((selector) => document.querySelector('.story').shadowRoot.querySelector(`.body:not(.gone) :is(${selector})`)?.textContent, selector);
/** Waits for something in the checkout to be so. */
const until = async (field, wanted) => { for (let tries = 0; tries < 250; tries += 1) { if (await page.evaluate((field) => document.querySelector('.story').checkout.state[field], field) === wanted) return; await wait(tries < 20 ? 5 : 20); } throw new Error(`never ${field} ${wanted}`); };
const phase = (wanted) => until('phase', wanted);

try {
  assert.equal(templates.length, 8);
  for (const { id, tag, compact } of process.env.ONLY ? [] : templates) {
    for (const mode of ['light', 'dark']) for (const locale of ['en', 'ar']) {
      const name = `${id} ${mode} ${locale}`;
      const attributes = { mode, locale };

      // Someone who has been here before pays with one press, or two where it starts as a button.
      await start(tag, attributes, { locale, customer: 'returning' });
      await check(`${name} returning`);
      if (compact) await press('.pay');
      for (const field of ['address', 'delivery', 'payment']) { await press(`.${field} .face`); await check(`${name} ${field}`); await press(`.${field} .face`); }
      await press('.delivery .face'); await press('.delivery .choice:nth-child(2)'); await phase('ready');
      assert.match(await read('.top .sum'), /319/, 'the new amount');
      await press('.pay'); await phase('paid'); await check(`${name} paid`);

      // Someone new is asked for what is missing, in order, and a bad address is not taken.
      await start(tag, attributes, { locale, customer: 'new' });
      if (compact) await press('.pay');
      await check(`${name} new`);
      await press('.send'); await until('problem', 'address');
      assert.equal(await page.evaluate(() => document.querySelector('.story').shadowRoot.querySelectorAll('[aria-invalid]').length), 5); await check(`${name} wrong`);
      await page.evaluate(() => { const values = { firstName: 'نورة', lastName: 'القحطاني', phone: '0501234567', line1: 'شارع العليا 12', city: 'الرياض' }; for (const input of document.querySelector('.story').shadowRoot.querySelectorAll('input')) { input.value = values[input.name]; input.dispatchEvent(new Event('input')); } });
      await press('.send'); await phase('ready');
      assert.ok(await page.evaluate(() => Boolean(document.querySelector('.story').shadowRoot.querySelector('.delivery.active'))), 'the delivery opens next');
      await press('.delivery .choice'); await phase('ready'); await check(`${name} complete`);

      for (const [outcome, end] of [['declined', 'failed'], ['unknown', 'unresolved'], ['offline', 'ready'], ['opening', 'leaving']]) {
        await start(tag, attributes, { locale, outcome });
        if (compact) await press('.pay');
        await press('.pay'); await phase(end); await check(`${name} ${outcome}`);
      }
    }
    console.log(`✓ ${id}`);
  }

  // The room it is given decides, not the size of the screen.
  for (const { id, tag, compact } of process.env.ONLY ? [] : templates) {
    for (const width of [280, 320, 360, 390, 430, 540, 640, 768, 1000, 1280]) for (const customer of ['returning', 'new']) {
      await start(tag, { locale: width % 20 ? 'ar' : 'en' }, { customer }, width);
      if (compact) await press('.pay');
      await check(`${id} ${width} ${customer}`, false);
      await press('.delivery .face'); await check(`${id} ${width} ${customer} open`, false);
    }
    // Seven figures, and three decimals where the currency has them.
    for (const currency of ['SAR', 'AED', 'KWD', 'BHD', 'QAR', 'OMR']) for (const locale of ['en', 'ar']) {
      await start(tag, { locale }, { currency, amount: 123456700, action: 'order' }, 280);
      if (compact) { await check(`${id} ${currency} ${locale} button`, false); await press('.pay'); }
      await press('.payment .face'); await check(`${id} ${currency} ${locale}`, false);
    }
  }
  console.log('✓ widths and currencies');
  // An element that has no order yet waits for one, and does not break the page.
  for (const { tag } of templates) { await page.evaluate((tag) => { document.querySelector('.story')?.remove(); document.querySelector('main').append(Object.assign(document.createElement(tag), { className: 'story' })); }, tag); assert.deepEqual(await page.problems(), [], `${tag} without an order`); }

  // Placements: opened, used, and closed in every way there is.
  for (const placement of ['sheet', 'side', 'floating', 'inline']) for (const dir of ['ltr', 'rtl']) {
    await start('fr-bento-pro', { bare: '', locale: dir === 'rtl' ? 'ar' : 'en' }, { customer: 'new' }, 1000);
    const seen = await page.evaluate(async (placement, dir) => {
      const beat = async () => { for (let i = 0; i < 2; i += 1) { await new Promise((done) => { requestAnimationFrame(() => setTimeout(done, 30)); }); for (const one of document.querySelector('fr-panel').shadowRoot.getAnimations()) one.finish(); } };
      document.querySelector('fr-panel')?.remove();
      const panel = Object.assign(document.createElement('fr-panel'), {}); panel.setAttribute('placement', placement); panel.setAttribute('dir', dir);
      let closed = 0; panel.addEventListener('close', () => { closed += 1; });
      const opener = Object.assign(document.createElement('button'), { textContent: 'open' }); const main = document.querySelector('main');
      main.append(opener, panel); panel.append(document.querySelector('.story')); opener.focus();
      const dialog = () => panel.shadowRoot.querySelector('dialog');
      if (!dialog()) { const box = panel.getBoundingClientRect(); const kept = [getComputedStyle(panel).position, Math.round(innerHeight - box.bottom), panel.scrollWidth <= innerWidth]; opener.remove(); return kept; }
      const states = [];
      const open = async () => { panel.show(); await beat(); const box = dialog().getBoundingClientRect(); return [dialog().matches(':modal'), placement === 'sheet' ? Math.round(innerHeight - box.bottom) : Math.round(dir === 'rtl' ? box.left : innerWidth - box.right)]; };
      states.push(await open());
      const bar = panel.shadowRoot.querySelector('.bar button'); const { width, height } = bar.getBoundingClientRect(); states.push(width >= 44 && height >= 44);
      bar.click(); await beat(); states.push(dialog().open, document.activeElement === opener);
      await open(); dialog().dispatchEvent(new Event('cancel', { cancelable: true })); await beat(); states.push(dialog().open);
      if (placement === 'sheet') {
        const grip = panel.shadowRoot.querySelector('.bar'); grip.setPointerCapture = () => {};
        const move = (type, y) => grip.dispatchEvent(new PointerEvent(type, { pointerId: 1, isPrimary: true, clientX: 200, clientY: y, bubbles: true }));
        await open(); move('pointerdown', 100); move('pointermove', 110); await beat(); await beat(); move('pointermove', 112); move('pointerup', 112); await beat(); states.push(dialog().open);
        move('pointerdown', 100); move('pointermove', 500); move('pointermove', 800); move('pointerup', 800); await beat(); states.push(dialog().open);
      }
      opener.remove();
      return [...states, closed];
    }, placement, dir);
    const wanted = { sheet: [[true, 0], true, false, true, false, true, false, 3], side: [[true, 0], true, false, true, false, 2], floating: ['fixed', 12, true], inline: ['static', seen[1], true] }[placement];
    assert.equal(JSON.stringify(seen), JSON.stringify(wanted), `${placement} ${dir}`);
    assert.deepEqual(await page.problems(), []);
  }
  // An on-screen keyboard takes the lower half. iOS says so only through the visual viewport.
  const above = await page.evaluate(async () => {
    const seen = Object.assign(new EventTarget(), { height: innerHeight, offsetTop: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { value: seen, configurable: true });
    const panel = document.createElement('fr-panel'); panel.setAttribute('placement', 'sheet'); { const long = document.createElement('div'); long.style.height = '3000px'; panel.append(long); }
    document.querySelector('main').append(panel); panel.show();
    seen.height = innerHeight - 336; seen.dispatchEvent(new Event('resize'));
    await new Promise((done) => { setTimeout(done, 30); });
    for (const one of panel.shadowRoot.getAnimations()) one.finish();
    const { top, bottom } = panel.shadowRoot.querySelector('dialog').getBoundingClientRect();
    panel.remove();
    return [Math.round(innerHeight - bottom), top >= 0];
  });
  assert.equal(JSON.stringify(above), '[336,true]', 'the sheet stands on the keyboard, and fits above it');
  console.log('✓ placements');
  console.log(`${checked} pictures checked in ${page.name}, ${Math.round((Date.now() - began) / 1000)} s`);
} catch (error) { console.log(error.message); process.exitCode = 1; }
await page.close(); site.close();
process.exit();
