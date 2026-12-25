// A card typed in every checkout, in a real browser, key by key: the practice form of the lab stands where a payment
// company's own would, in a frame of another origin. Looked at: what is shown after each digit, where the cursor goes,
// when an error appears and when not, and that no digit ever leaves the frame.
//   npm run build && TOOLS=<directory with axe-core and puppeteer-core> [ENGINE=webkit] node test/cards.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { templates } from '../dist/catalog.js';
import { checksum } from '../dist/cards.js';
import { engine, from, open, serve, wait } from './engine.mjs';

// The practice form is written into the page, so the policy has to allow what a payment company's domain would be named for.
const site = await serve({ '/': '<!doctype html><html lang="en"><title>x</title><meta name="viewport" content="width=device-width"><body><main></main><script type="module" src="/lab.js"></script></body></html>', '/lab.js': readFileSync(fileURLToPath(new URL('../dist/lab.min.js', import.meta.url))), '/axe.js': readFileSync(from.resolve('axe-core/axe.min.js')),
  // What HyperPay's script does with its settings, as its documentation describes them. The script itself was never run here.
  '/hyperpay.js': "{ const { wpwlOptions: o } = window; window.widget = { options: JSON.parse(JSON.stringify(o)), form: document.querySelector('form.paymentWidgets')?.dataset.brands, say: (name, ...given) => o[name](...given) }; }" }, "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-src 'self'");
const page = await open(); const began = Date.now(); const FRAME = '.story iframe';
await page.goto(site.url);
await page.evaluate(() => { document.body.style.margin = '0'; window.heard = []; addEventListener('message', ({ data }) => window.heard.push(JSON.stringify(data)), true); return new Promise((done, no) => { document.head.append(Object.assign(document.createElement('script'), { src: '/axe.js', onload: () => done(), onerror: no })); }); });
const finish = (start) => { for (let last = 0; last < 10; last += 1) if (checksum(start + last)) return start + last; };
const MADA = finish('484783123456789'); const VISA = '4111111111111111'; const AMEX = '378282246310005';

const start = async (tag, attributes, options, width = 340) => {
  await page.evaluate(async (tag, attributes, options, width) => {
    const { demoCheckout } = await import('/lab.js');
    document.querySelector('.story')?.remove();
    document.querySelector('[data-fr-bank]')?.remove();
    const node = Object.assign(document.createElement(tag), { className: 'story' });
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    const { pick = 'card', ...rest } = options;
    node.checkout = demoCheckout({ pace: 1, card: 'here', ...rest });
    const main = document.querySelector('main'); main.style.width = `${width}px`; main.append(node);
    await node.checkout.load(); node.checkout.select(pick);
    // Some start as a button, and the island asks for the delivery and the way to pay first.
    const press = (selector) => node.shadowRoot.querySelector(selector)?.click();
    if (/one|adaptive/.test(tag)) press('.pay');
    if (tag === 'fr-island') { press('.go'); if (!rest.only) press('.row.on'); [...node.shadowRoot.querySelectorAll('.view:last-child .row')][pick === 'card' ? 0 : 1].click(); }
    if (pick !== 'card') return;
    for (let tries = 0; tries < 100 && !node.querySelector('iframe'); tries += 1) await new Promise((done) => { setTimeout(done, 10); });
  }, tag, attributes, options, width);
  if (!options?.pick) await page.inside(FRAME, async () => { for (let tries = 0; tries < 100 && !document.querySelector('form'); tries += 1) await new Promise((done) => { setTimeout(done, 10); }); });
};
/** What the customer sees around the form. */
const seen = async () => { await wait(20); return page.evaluate(() => {
  const root = (host) => host.shadowRoot; const box = root(document.querySelector('.story')).querySelector('.card-form');
  const shown = (kind) => [...box.querySelectorAll(`.net${kind}`)].map(({ dataset }) => dataset.net);
  return { on: shown('.on'), here: shown(':not(.off)'), label: box.querySelector('.marks').getAttribute('aria-label'), hint: box.querySelector('.hint').textContent, bad: box.querySelector('.hint').classList.contains('bad'), ready: box.querySelector('.plastic')?.classList.contains('ready') ?? false, flip: box.querySelector('.plastic')?.classList.contains('flip') ?? false, dots: [...box.querySelectorAll('.digits .dots')].map((group) => group.children.length).join(' '), state: document.querySelector('.story').cardFields.state };
}); };
const cursor = () => page.inside(FRAME, () => document.activeElement?.name);
const value = (name) => page.inside(FRAME, (name) => document.querySelector(`[name=${name}]`).value, name);
/** The button that the customer sees, wherever this checkout has it. */
const BUTTON = `const host = document.querySelector('.story'); const button = host.shadowRoot.querySelector('.board~.pay, .send') ?? host.shadowRoot.querySelector('fr-pay')?.shadowRoot.querySelector('.pay');`;
const pay = () => page.evaluate(`(() => { ${BUTTON} button.click(); })()`);
const says = () => page.evaluate(`(() => { ${BUTTON} return button.textContent.trim(); })()`);
/** Everything the customer can read. */
const read = () => page.evaluate(() => { const all = (root) => [...root.querySelectorAll('*')].map((node) => (node.shadowRoot ? all(node.shadowRoot) : '')).join(' ') + ' ' + root.textContent; return all(document.querySelector('.story').shadowRoot).replace(/\s+/g, ' '); });
const SAFE = /encrypted|مشفّرة/;
const phase = async (wanted) => { for (let tries = 0; tries < 200; tries += 1) { if (await page.evaluate(() => document.querySelector('.story').checkout.state.phase) === wanted) return; await wait(10); } throw new Error(`never ${wanted}`); };
let pictures = 0;
const check = async (story) => {
  const wrong = await page.evaluate(async () => {
    const host = document.querySelector('.story'); const roots = (root) => [root, ...[...root.querySelectorAll('*')].flatMap((node) => (node.shadowRoot ? roots(node.shadowRoot) : []))];
    for (const root of roots(host.shadowRoot)) for (const one of root.getAnimations()) if (one.effect.getComputedTiming().endTime !== Infinity) one.finish();
    const { violations } = await window.axe.run(host, { iframes: false, rules: { region: { enabled: false }, 'frame-tested': { enabled: false } } });
    const found = violations.flatMap(({ id, nodes }) => nodes.map((node) => `${id}: ${node.html.slice(0, 120)} ${node.any[0]?.message ?? ''}`));
    const main = document.querySelector('main'); if (main.scrollWidth > main.clientWidth + 0.5) found.push('the page scrolls sideways');
    const box = host.shadowRoot.querySelector('.card-form'); if (box) for (const node of [box, ...box.children]) if (node.scrollWidth > node.clientWidth + 1) found.push(`too wide: ${node.className} ${node.scrollWidth}>${node.clientWidth}`);
    return found;
  });
  wrong.push(...await page.problems());
  assert.deepEqual(wrong, [], story);
  if (process.env.PICTURES) await page.picture(join(process.env.PICTURES, `card-${story.replaceAll(' ', '-')}.png`));
  pictures += 1;
};

try {
  for (const tag of [...templates.map(({ tag }) => tag), 'fr-checkout', 'fr-island']) for (const locale of ['en', 'ar']) for (const mode of tag.match(/checkout|island/) ? ['light'] : ['light', 'dark']) {
    const name = `${tag.slice(3)} ${mode} ${locale}`;
    await start(tag, { locale, mode }, { locale });
    let now = await seen(); assert.deepEqual([now.on, now.here, SAFE.test(now.hint)], [[], ['mada', 'visa', 'mastercard'], true], name); await check(`${name} empty`);
    // The marks themselves: mada first, as high as the others, and its letters dark on the light card.
    const drawn = await page.evaluate(() => [...document.querySelector('.story').shadowRoot.querySelectorAll('.upper .net')].map((node) => { const mark = node.querySelector('.logo'); return [node.dataset.net, Math.round(mark.getBoundingClientRect().height), getComputedStyle([...mark.querySelectorAll('path')].at(-1)).fill]; }));
    assert.deepEqual(drawn.map(([id]) => id), ['mada', 'visa', 'mastercard']); assert.ok(drawn[0][1] >= 20 && drawn[0][1] >= drawn[1][1] && drawn[2][1] - drawn[0][1] <= 1, JSON.stringify(drawn)); assert.equal(drawn[0][2], 'rgb(39, 41, 45)');
    // The marks change with the first digit, and again when the BIN is known. Arabic digits are read as they are.
    const keys = [...MADA].map((digit, at) => (locale === 'ar' && at < 8 ? String.fromCharCode(0x660 + Number(digit)) : digit));
    await page.type(FRAME, 'number', keys.slice(0, 1)); now = await seen(); assert.deepEqual([now.on, now.here], [['visa'], ['mada', 'visa']]);
    await page.type(FRAME, '', keys.slice(1, 5)); now = await seen(); assert.deepEqual([now.on, now.here], [['visa'], ['mada', 'visa']]);
    await page.type(FRAME, '', keys.slice(5, 6)); now = await seen(); assert.deepEqual([now.on, now.here, SAFE.test(now.hint)], [['mada', 'visa'], ['mada', 'visa'], true]); assert.match(now.label, locale === 'ar' ? /مدى، فيزا/ : /mada, Visa/);
    assert.equal(await cursor(), 'number');
    await page.type(FRAME, '', keys.slice(6)); await wait(30);
    assert.equal(await value('number'), MADA.replace(/(\d{4})(?=\d)/g, '$1 ')); assert.equal(await cursor(), 'expiry', 'the cursor goes on by itself');
    await page.type(FRAME, '', ['1', '2', '3']); now = await seen(); assert.deepEqual([SAFE.test(now.hint), now.ready, now.flip], [true, false, false], 'nothing is called wrong while it is typed');
    await page.type(FRAME, '', ['0']); await wait(30); assert.deepEqual([await value('expiry'), await cursor()], ['12/30', 'cvv']);
    await page.type(FRAME, '', ['1', '2', '3']); now = await seen(); assert.deepEqual([now.ready, now.flip], [true, true]); assert.doesNotMatch(now.hint, SAFE); assert.match(await says(), /299/); await check(`${name} ready`);
    await pay(); await phase('paid');
  }
  console.log('✓ a mada card in ten checkouts, in two languages');

  for (const tag of ['fr-bento-pro', 'fr-checkout', 'fr-island']) {
    // Sent too early: told what is missing, and taken there.
    await start(tag, { locale: 'en' }, {}); await pay(); let now = await seen(); assert.deepEqual([now.hint, now.bad], ['Please check the card number.', true]);
    // WebKit lets nobody put the cursor into a frame of another origin that the customer has not touched yet.
    if (engine === 'chrome') assert.equal(await cursor(), 'number');
    await check(`${tag.slice(3)} early`);
    // A slip in the number is not called one before the customer goes on.
    await page.type(FRAME, 'number', [...'5555555555554443']); now = await seen(); assert.deepEqual([now.bad, now.on], [true, ['mastercard']], 'it was already marked, and is not right yet');
    await page.type(FRAME, '', ['Backspace']); now = await seen(); assert.equal(now.bad, true, 'the empty fields are still asked for'); assert.match(now.hint, /expiry/);
    await start(tag, { locale: 'en' }, {}); await page.type(FRAME, 'number', [...'5555555555554443']); now = await seen(); assert.match(now.hint, SAFE, 'no error under the fingers'); assert.equal(await cursor(), 'number');
    await page.type(FRAME, 'expiry', []); now = await seen(); assert.deepEqual([now.hint, now.bad], ['Please check the card number.', true]); await check(`${tag.slice(3)} slip`);
    await page.type(FRAME, 'number', ['End', 'Backspace', '4']); now = await seen(); assert.equal(now.bad, false); assert.equal(await cursor(), 'expiry');
    // American Express: fifteen digits in other groups, and four for the code. This shop did not name it.
    await start(tag, { locale: 'en' }, {}); await page.type(FRAME, 'number', [...AMEX]); await wait(30); assert.equal(await value('number'), '3782 822463 10005'); now = await seen(); assert.deepEqual([now.on, now.hint, now.bad, now.dots], [['amex'], 'American Express may not be accepted here.', false, '4 6 5']);
    await page.type(FRAME, '', [...'1230']); await wait(30); await page.type(FRAME, '', [...'123']); now = await seen(); assert.equal(now.ready, false); await page.type(FRAME, '', ['4']); now = await seen(); assert.equal(now.ready, true, 'and the payment company decides'); await check(`${tag.slice(3)} amex`);
    // A digit changed in the middle leaves the cursor where it was.
    await start(tag, { locale: 'en' }, {}); await page.type(FRAME, 'number', [...VISA.slice(0, 12), 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'Backspace', '2']);
    assert.deepEqual([await value('number'), await page.inside(FRAME, () => document.activeElement.selectionStart)], ['4111 1112 1111', 9]);
  }
  console.log('✓ slips, other networks, and going back');

  // From the smallest phone to a wide screen, and a phone on its side: nothing is cut off or too small to touch, the fields and
  // the picture keep one edge, and with room to spare the card stands beside the ways to pay.
  for (const { tag } of [...templates, { tag: 'fr-checkout' }, { tag: 'fr-island' }]) for (const width of [280, 320, 360, 390, 430, 540, 640, 768, 1024, 1440]) {
    const locale = width % 100 ? 'en' : 'ar'; const name = `${tag.slice(3)} ${width}`;
    await start(tag, { locale: width % 20 ? 'ar' : 'en' }, { locale, only: width % 3 ? 'payment' : undefined }, width); await page.type(FRAME, 'number', [...VISA]); await wait(60);
    const wrong = await page.evaluate((tag, width) => {
      const host = document.querySelector('.story'); const all = (root) => [...root.querySelectorAll('*')].flatMap((node) => [node, ...(node.shadowRoot ? all(node.shadowRoot) : [])]); const nodes = all(host.shadowRoot); const found = [];
      for (const one of [host.shadowRoot, ...nodes.filter((node) => node.shadowRoot).map((node) => node.shadowRoot)]) for (const move of one.getAnimations()) if (move.effect.getComputedTiming().endTime !== Infinity) move.finish();
      const box = (node) => node.getBoundingClientRect(); const near = (a, b) => Math.abs(a - b) <= 1;
      for (const node of nodes) if (node.matches('button,label,input:not([type=radio])') && box(node).width && (box(node).height < 43.9 || box(node).width < 43.9)) found.push(`small: ${node.className} ${box(node).width}x${box(node).height}`);
      const main = document.querySelector('main'); if (main.scrollWidth > main.clientWidth + 0.5) found.push('the page scrolls sideways');
      const frame = box(host.querySelector('iframe')); const form = box(host.shadowRoot.querySelector('.card-form')); const picture = box(host.shadowRoot.querySelector('.plastic')); const hint = box(host.shadowRoot.querySelector('.hint'));
      const send = nodes.find((node) => node.matches('.pay,.send') && box(node).width); if (box(send).top < Math.max(frame.bottom - 4, hint.bottom)) found.push('the button is over the form');
      if (frame.width < 150 || frame.height > 230) found.push(`the fields have ${frame.width}x${frame.height}`);
      const beside = picture.right <= frame.left + 4 || frame.right <= picture.left + 4;
      if (beside ? frame.top > picture.top + 4 : frame.top < picture.bottom) found.push('the picture and the fields overlap');
      if (!beside && picture.width < 419 && !near(picture.left, frame.left) && !tag.includes('island')) found.push(`edges ${picture.left} ${frame.left}`);
      const ways = nodes.filter((node) => node.matches('.open .choice')).map(box); if (width >= 640 && ways.length && !tag.includes('wallet') && !ways.every((way) => (way.right <= form.left || way.left >= form.right) && way.height < 90)) found.push('the card is not beside the ways to pay');
      return found;
    }, tag, width);
    assert.deepEqual([...wrong, ...await page.problems()], [], name); if (process.env.PICTURES) await page.picture(join(process.env.PICTURES, `width-${name.replaceAll(' ', '-')}.png`)); pictures += 1;
  }
  console.log('✓ ten checkouts from 280 to 1440 pixels');

  // Every way a payment can end, where nothing but the payment is asked for: the card is refused for each reason, and the next
  // one works.
  const REASONS = { insufficient_funds: [/not enough money/, /غير كافٍ/], expired_card: [/has expired/, /انتهت صلاحية/], wrong_details: [/did not recognise/, /لم يتعرّف/], limit: [/above the limit/, /أعلى من حد/], not_allowed: [/cannot be used/, /لا يمكن استخدام/], authentication: [/could not confirm/, /لم يتمكن مصرفك/], declined: [/declined it/, /رفضها مصرفك/] };
  const fill = async () => { await page.type(FRAME, 'number', [...MADA]); await wait(30); await page.type(FRAME, 'expiry', [...'1230']); await wait(30); await page.type(FRAME, 'cvv', [...'123']); await wait(20); };
  for (const { tag } of [...templates, { tag: 'fr-checkout' }, { tag: 'fr-island' }]) {
    const some = process.env.ALL || ['fr-bento-pro', 'fr-checkout', 'fr-island'].includes(tag) ? Object.keys(REASONS) : ['insufficient_funds', 'wrong_details'];
    for (const [at, locale] of ['en', 'ar'].entries()) for (const outcome of some) {
      await start(tag, { locale }, { locale, outcome, only: 'payment' }); assert.equal(await page.evaluate(() => document.querySelector('.story').shadowRoot.querySelectorAll('.address,.delivery').length), 0);
      await fill(); await pay(); await phase('failed'); await wait(60);
      assert.match(await read(), REASONS[outcome][at], `${tag} ${locale} ${outcome}`); if (outcome === 'insufficient_funds') await check(`${tag.slice(3)} ${locale} refused`);
      // The card is empty again: its token was good for one try.
      for (let tries = 0; tries < 50 && !(await page.evaluate(() => document.querySelector('.story iframe') !== null)); tries += 1) await wait(10);
      await page.inside(FRAME, async () => { for (let tries = 0; tries < 100 && !document.querySelector('form'); tries += 1) await new Promise((done) => { setTimeout(done, 10); }); }); assert.equal(await value('number'), '');
    }
    // The bank's page: approved, refused, and left without an answer.
    for (const [how, end, words] of [['yes', 'paid', /Thank you/], ['no', 'failed', /could not confirm/], ['back', 'failed', /have not paid yet/]]) {
      await start(tag, {}, { outcome: 'bank', only: 'payment' }); await fill(); await pay();
      for (let tries = 0; tries < 100 && !(await page.evaluate(() => Boolean(document.querySelector('[data-fr-bank]')))); tries += 1) await wait(10);
      await page.evaluate((how) => document.querySelector(`[data-how=${how}]`).click(), how); await phase(end); await wait(40); assert.match(await read(), words, `${tag} ${how}`);
    }
    for (const [outcome, end, words] of [['processing', 'processing', /being checked/], ['unknown', 'unresolved', /do not pay again/], ['offline', 'ready', /cannot reach/]]) { await start(tag, {}, { outcome, only: 'payment' }); await fill(); await pay(); await phase(end); await wait(40); assert.match(await read(), words, `${tag} ${outcome}`); await check(`${tag.slice(3)} ${outcome}`); }
    // The wallet: its own button, and none of ours beside it.
    await start(tag, {}, { only: 'payment', pick: 'apple_pay' }); assert.equal(await page.evaluate(`(() => { ${BUTTON} return !button || button.hidden || button.offsetParent === null; })()`), true, `${tag} has two buttons`); await check(`${tag.slice(3)} wallet`);
    await page.evaluate(() => document.querySelector('.story [data-fr-card] button').click()); await phase('paid');
  }
  console.log('✓ refused, sent to the bank, left waiting, and paid with a wallet');

  // Typing survives a look at another way to pay. Fields that cannot be shown make way for the provider's page.
  await start('fr-bento-pro', {}, { only: 'payment' }); await page.type(FRAME, 'number', [...VISA]); await wait(30);
  await page.evaluate(() => { const { checkout } = document.querySelector('.story'); checkout.select('tabby'); checkout.select('card'); }); await wait(30); assert.equal(await value('number'), '4111 1111 1111 1111'); assert.deepEqual((await seen()).on, ['visa']);
  await page.evaluate(() => document.querySelector('.story').checkout.withoutFields()); await wait(20); assert.deepEqual([await page.evaluate(() => document.querySelector('.story iframe')?.offsetParent ?? null), /299/.test(await says())], [null, true]); await check('bento-pro without fields');
  console.log('✓ another way and back, and no fields at all');

  // HyperPay's own form, which is the one that a real shop gets today: its button, its fields, and our marks above it.
  for (const tag of ['fr-wallet-stack', 'fr-checkout', 'fr-island']) {
    await page.evaluate(async (tag) => {
      const { createCheckout } = await import('/lab.js'); document.querySelector('.story').remove(); delete window.widget; window.wpwlOptions = { style: 'plain' };
      const answers = { session: { order: { id: '1', amount: 24900, currency: 'SAR' }, status: 'open', testMode: true, methods: [{ id: 'card', includes: ['mada', 'visa', 'mastercard'] }] }, pay: { status: 'open', next: { type: 'widget', scriptUrl: '/hyperpay.js', brands: 'MADA VISA MASTER' }, resultUrl: 'https://shop.example/1' } };
      const node = Object.assign(document.createElement(tag), { className: 'story' }); node.checkout = createCheckout({ order: '1', fetch: async (url) => Response.json(answers[url.includes('session') ? 'session' : 'pay']) });
      document.querySelector('main').append(node); await node.checkout.load(); await node.checkout.pay();
      for (let tries = 0; tries < 100 && !window.widget; tries += 1) await new Promise((done) => { setTimeout(done, 10); });
    }, tag);
    assert.deepEqual(await page.evaluate(() => ({ options: window.widget.options, form: window.widget.form })), { options: { brandDetection: true, brandDetectionType: 'binlist', brandDetectionPriority: ['MADA', 'VISA', 'MASTER'], style: 'plain' }, form: 'MADA VISA MASTER' });
    const now = await page.evaluate(async () => { const { widget } = window; const box = document.querySelector('.story').shadowRoot.querySelector('.card-form'); const look = () => [[...box.querySelectorAll('.net.on')].map(({ dataset }) => dataset.net).join('+'), box.querySelector('.hint').textContent]; const seen = [];
      widget.say('onDetectBrand', ['MADA', 'VISA'], 'MADA', 'wpwl-1'); seen.push(look()); widget.say('onBlurCardNumber', false); seen.push(look()); widget.say('onBlurCardNumber', true); widget.say('onDetectBrand', [], undefined, 'wpwl-1'); seen.push(look(), box.querySelector('.pay') === null); return seen; });
    assert.deepEqual(now.map((one) => (Array.isArray(one) ? [one[0], SAFE.test(one[1]) ? 'safe' : one[1]] : one)), [['mada+visa', 'safe'], ['mada+visa', 'Please check the card number.'], ['', 'safe'], true], tag); assert.deepEqual(await page.problems(), []);
  }
  console.log('✓ the settings and answers of HyperPay\'s form');
  await start('fr-bento-pro', {}, {});

  // Whatever was typed in all of these, the page around the form never had it.
  const [heard, kept] = await page.evaluate(() => [window.heard.join('\n'), document.documentElement.outerHTML.replace(/srcdoc="[^"]*"/g, '') + JSON.stringify({ ...sessionStorage, ...localStorage })]);
  assert.ok(heard.length > 1000); for (const text of [heard, kept]) assert.doesNotMatch(text, /4847|4111|5555|3782|\b\d{5,}\b(?!px)/);
  assert.equal(await page.evaluate(() => { try { return document.querySelector('.story iframe').contentDocument; } catch { return null; } }), null, 'and cannot look into it');
  console.log(`✓ no digit left the frame\n${pictures} pictures checked in ${page.name}, ${Math.round((Date.now() - began) / 1000)} s`);
} catch (error) { console.log(error.stack); process.exitCode = 1; }
await page.close(); site.close();
process.exit();
