import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createCheckout, type CheckoutState } from '../src/headless.ts';
import { marks } from '../src/marks.ts';
import { addSigns, priceText, signs, signSize, signSvg } from '../src/currency.ts';
import { speak, splitAmount } from '../src/messages.ts';
import { ball, box, neck, spring, step } from '../src/liquid.ts';
import { contrast, presets, toCss, tokens } from '../src/theme.ts';

describe('themes', () => {
  const pairs = [['--fr-ink', '--fr-ground', 7], ['--fr-ink', '--fr-surface', 4.5], ['--fr-muted', '--fr-surface', 4.5], ['--fr-on-accent', '--fr-accent', 4.5], ['--fr-on-accent', '--fr-accent-well', 4.5], ['--fr-accent-ring', '--fr-ground', 3], ['--fr-good', '--fr-surface', 4.5], ['--fr-bad', '--fr-surface', 4.5]] as const;
  it('stay readable: every preset, and a brand colour nobody chose for its contrast', () => {
    const themes = [...Object.keys(presets).map((preset) => ({ preset: preset as 'plain' })), { accent: '#ffe600' }, { accent: '#ff7a00' }, { preset: 'night' as const, accent: '#222222' }, { ground: '#101010', surface: '#1c1c1c', ink: '#333333' }];
    for (const theme of themes) {
      const made = tokens(theme);
      for (const [a, b, least] of pairs) assert.ok((contrast(made[a]!, made[b]!) ?? 0) >= least, `${JSON.stringify(theme)}: ${a} ${made[a]} on ${b} ${made[b]} is ${contrast(made[a]!, made[b]!)?.toFixed(2)}`);
    }
  });
  it('become a style sheet, and survive nonsense', () => {
    assert.match(toCss({ preset: 'sea', radius: 4 }, '.pay'), /^\.pay \{\n[^]*--fr-radius: 4px;/);
    assert.equal(tokens({ preset: 'nothing' as 'plain' })['--fr-accent'], presets.plain.accent);
  });
});

describe('words, money and dates', () => {
  it('say the same things in both languages', () => {
    const [en, ar] = [speak('en'), speak('ar-SA')];
    for (const key of ['pay', 'unresolvedMore', 'declined', 'safe', 'part2'] as const) assert.ok(en.say(key) && ar.say(key) && en.say(key) !== ar.say(key), key);
    assert.deepEqual([en.dir, ar.dir, en.name('mada'), ar.name('mada')], ['ltr', 'rtl', 'mada', 'مدى']);
    assert.deepEqual([ar.parts(2, 'tabby'), ar.parts(4, 'tabby'), ar.parts(12, 'tamara')], ['دفعتان مع تابي', '4 دفعات مع تابي', '12 دفعة مع تمارا']);
  });
  it('write amounts in the currency\'s own decimals, in digits every shop uses, on Gregorian dates', () => {
    const plain = (text: string) => text.replace(/[\u200e\u200f\u061c]/g, '').replace(/\u00a0/g, ' ');
    assert.equal(plain(speak('en').money(24900, 'SAR')), 'SAR 249.00');
    assert.match(plain(speak('ar').money(24900, 'SAR')), /249\.00/);
    assert.match(plain(speak('ar').money(12345, 'KWD')), /12\.345/);
    assert.match(speak('ar').date(new Date(2026, 11, 23)), /23.*ديسمبر/);
  });
  it('draw the currency sign the way the central banks ask, and fall back to letters', () => {
    const price = priceText(24950, 'SAR', 'ar');
    assert.deepEqual([price.major, price.minor, price.minus], ['249', '.50', '']);
    assert.match(price.label, /249\.50.*ريال سعودي/);
    assert.match(priceText(24950, 'SAR', 'en').label, /249\.50 Saudi riyals/);
    assert.equal(priceText(-500, 'SAR').minus + priceText(-500, 'SAR').major, '\u22125');
    // The proportions of the bank's file, 3000 by 3353.
    const { width, height } = signs['SAR']!;
    assert.ok(Math.abs(width / height - 3000 / 3353) < 0.0005);
    const size = signSize(signs['SAR']!);
    assert.ok(Math.abs(parseFloat(size.width) / parseFloat(size.height) - width / height) < 0.002, 'it is not stretched');
    assert.match(signSvg('AED')!, /^<svg [^>]*fill="currentColor" role="img" aria-label="AED"><path d="m/);
    // Kuwait has published no sign, so the dinar keeps its letters until the page asks for the written mark.
    assert.deepEqual([priceText(12345, 'KWD').sign, priceText(12345, 'KWD').code, signSvg('KWD')], [undefined, 'KWD', undefined]);
    assert.match(signSvg('OMR')!, /aria-label="OMR"/);
    assert.equal(priceText(100, 'SAR', 'en', false).sign, undefined);
  });
  it('split without losing a halala', () => {
    assert.deepEqual(splitAmount(10001, 4), [2501, 2500, 2500, 2500]);
    assert.deepEqual(splitAmount(37350, 4), [9339, 9337, 9337, 9337]);
  });
});

describe('the headless checkout', () => {
  const session = { order: { id: '1', amount: 100, currency: 'SAR' }, status: 'open', methods: [{ id: 'apple_pay', includes: [] }, { id: 'card', includes: ['mada'] }], testMode: true };
  const make = (answers: Record<string, unknown | (() => unknown)>, options = {}) => {
    const seen: string[] = [];
    const client = createCheckout({ order: '1', waits: [0, 1, 1, 1, 1], leave: ({ url }) => { seen.push(`left for ${url}`); }, ...options, fetch: (async (url: string) => { const key = Object.keys(answers).find((name) => url.includes(`/${name}`))!; const value = answers[key]; const body = typeof value === 'function' ? value() : value; if (body instanceof Error) throw body; return new Response(JSON.stringify(body), { status: (body as { error?: string }).error === 'not_found' ? 404 : 200 }); }) as typeof fetch });
    client.subscribe(({ phase, problem }: CheckoutState) => { const now = problem ? `${phase}:${problem}` : phase; if (seen.at(-1) !== now) seen.push(now); });
    return { client, seen };
  };
  it('hides Apple Pay where the browser has none, and starts with what is left', async () => {
    const { client } = make({ session });
    await client.load();
    assert.deepEqual([client.state.methods.map(({ id }) => id), client.state.selected], [['card'], 'card']);
  });
  it('goes from choosing to the payment page', async () => {
    const { client, seen } = make({ session, pay: { status: 'open', next: { type: 'redirect', url: 'https://pay.example' } } });
    await client.load(); await client.pay();
    assert.deepEqual(seen, ['loading', 'ready', 'starting', 'leaving', 'left for https://pay.example']);
  });
  it('waits for a slow provider, and says so instead of guessing', async () => {
    let asked = 0;
    const { client, seen } = make({ session: { ...session, status: 'processing' }, status: () => ({ status: ++asked < 4 ? 'processing' : 'paid' }) });
    await client.load();
    assert.deepEqual(seen, ['loading', 'checking', 'processing', 'paid']);
  });
  it('gives a provider a moment before it says that nothing was paid', async () => {
    let asked = 0;
    const { client } = make({ session, status: () => ({ status: ++asked < 3 ? 'open' : 'paid' }) }, { returned: true });
    await client.load();
    assert.equal(client.state.phase, 'paid');
  });
  it('sends one request for a button pressed twice', async () => {
    let sent = 0;
    const { client } = make({ session, pay: () => { sent += 1; return { status: 'open', next: { type: 'redirect', url: 'https://pay.example' } }; } });
    await client.load(); await Promise.all([client.pay(), client.pay()]); await client.pay();
    assert.equal(sent, 1);
  });
  it('knows by itself that this tab has been away to pay', async () => {
    const kept = new Map<string, string>();
    Object.assign(globalThis, { sessionStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value), removeItem: (key: string) => kept.delete(key) } });
    const answers = { session, status: { status: 'open' }, pay: { status: 'open', next: { type: 'redirect', url: 'https://pay.example' } } };
    const { client } = make(answers);
    await client.load(); await client.pay();
    const back = make(answers).client;
    await back.load();
    assert.equal(back.state.problem, 'open');
    const visit = make(answers).client;
    await visit.load();
    delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
    assert.equal(visit.state.phase, 'ready');
  });
  it('tells someone who came back without paying that nothing was taken', async () => {
    const { client } = make({ session, status: { status: 'open' } }, { returned: true });
    await client.load();
    assert.deepEqual([client.state.phase, client.state.problem], ['failed', 'open']);
  });
  it('survives a lost connection and an order that is not there', async () => {
    const lost = make({ session, pay: new TypeError('offline') });
    await lost.client.load(); await lost.client.pay();
    assert.deepEqual([lost.client.state.phase, lost.client.state.problem], ['ready', 'unavailable']);
    const gone = make({ session: { error: 'not_found' } });
    await gone.client.load();
    assert.deepEqual([gone.client.state.phase, gone.client.state.problem], ['unavailable', 'gone']);
  });
  it('shows a provider\'s own card form when that is how it works', async () => {
    const { client } = make({ session, pay: { status: 'open', resultUrl: 'https://shop.example/o/1', next: { type: 'widget', scriptUrl: 'https://eu-test.oppwa.com/v1/paymentWidgets.js', brands: 'MADA VISA' } } });
    await client.load(); await client.pay();
    assert.deepEqual([client.state.phase, client.state.widget?.resultUrl], ['ready', 'https://shop.example/o/1']);
  });
  it('is a Svelte store: it calls back at once, and stops when asked', () => {
    const { client } = make({ session });
    let heard = 0;
    const stop = client.subscribe(() => { heard += 1; });
    assert.equal(heard, 1); stop(); client.setLocale('ar');
    assert.equal(heard, 1);
  });
});

describe('the island', () => {
  it('moves the same on a slow screen as on a fast one, and comes to rest', () => {
    const run = (ms: number) => { const s = spring(0, 320, 26); s.to = 300; const seen: number[] = []; for (let t = 0; t < 1600; t += ms) { step(s, ms, 0.1); if ((t + ms) % 64 === 0) seen.push(s.x); } return { s, seen }; };
    const [fast, slow] = [run(8), run(32)];
    fast.seen.forEach((x, at) => assert.ok(Math.abs(x - slow.seen[at]!) < 0.01));
    assert.deepEqual([fast.s.x, fast.s.v], [300, 0]);
    assert.ok(Math.max(...fast.seen) < 330, 'it passes its place by a little and not more');
  });
  it('keeps its speed when it is sent elsewhere halfway', () => {
    const s = spring(0, 320, 26); s.to = 300;
    for (let i = 0; i < 6; i++) step(s, 16, 0.1);
    const [x, v] = [s.x, s.v]; s.to = 0; step(s, 4, 0.1);
    assert.ok(v > 0 && s.x > x, 'no jump and no sudden turn');
  });
  it('draws a neck that thins and snaps, on either side, without a broken number', () => {
    const waist = (x2: number, wall = 0) => { const path = neck(28, 28, x2, 22, 28, 57, wall); assert.doesNotMatch(path, /NaN|Infinity/); return path; };
    assert.equal(waist(28 + 5), '', 'still inside'); assert.equal(waist(28 + 58), '', 'free');
    const height = (path: string) => { const [top] = /M[^C]+/.exec(path)!; const last = path.slice(path.lastIndexOf(' ') + 1, -1); return Number(last.split(',')[1]) - Number(top.split(',')[1]); };
    const seen = [40, 48, 52, 55, 56.9].map((d) => height(waist(28 + d)));
    seen.reduce((before, now) => { assert.ok(now < before, `${now} is thinner than ${before}`); return now; });
    assert.ok(seen.at(-1)! < 2);
    for (let d = 1; d < 57; d += 0.5) { waist(28 + d); waist(28 - d, 1); }
    assert.match(box(0, 200, 56, 28) + ball(1, 28, 22), /^M28,0H172/);
  });
});

describe('the written marks', () => {
  it('cover the other currencies, in the shape of a sign, and only when asked for', () => {
    for (const [currency, { width, height, path }] of [...Object.entries(marks), ...Object.entries(signs)]) assert.ok(/^[A-Z]{3}$/.test(currency) && width > 0 && height > 0 && /^[Mm][\d.,\-\sA-Za-z]+$/.test(path), currency);
    assert.deepEqual(Object.keys(marks).filter((currency) => currency in signs), []);
    addSigns({ JOD: marks['JOD']!, 'not a code': marks['JOD']! });
    assert.deepEqual([priceText(100, 'JOD').sign, signSvg('not a code'), priceText(100, 'QAR').sign], [marks['JOD'], undefined, undefined]);
  });
});

describe('the currencies of the Gulf', () => {
  const plain = (text: string) => text.replace(/[\u200e\u200f\u061c]/g, '');
  it('have their own decimals, and a sign where one could be checked', () => {
    const seen = ['SAR', 'AED', 'QAR', 'KWD', 'BHD', 'OMR'].map((currency) => { const { major, minor, code, sign } = priceText(1234500, currency, 'en'); return [currency, major + minor, sign ? 'sign' : plain(code)]; });
    assert.deepEqual(seen, [['SAR', '12,345.00', 'sign'], ['AED', '12,345.00', 'sign'], ['QAR', '12,345.00', 'QAR'], ['KWD', '1,234.500', 'KWD'], ['BHD', '1,234.500', 'BHD'], ['OMR', '1,234.500', 'sign']]);
    assert.deepEqual(['QAR', 'KWD', 'BHD', 'OMR'].map((currency) => plain(priceText(100, currency, 'ar').code)), ['ر.ق.', 'د.ك.', 'د.ب.', 'ر.ع.']);
    for (const currency of ['KWD', 'BHD', 'OMR']) assert.equal(splitAmount(10001, 4).reduce((sum, part) => sum + part), 10001, currency);
  });
});

describe('the engine without a browser', () => {
  it('loads and pays in a place that has no document, no window and no storage', async () => {
    const { execFileSync } = await import('node:child_process');
    // Another process, where whatever belongs to a browser throws when it is touched.
    const code = `for (const name of ['document', 'window', 'location', 'sessionStorage', 'localStorage', 'HTMLElement', 'customElements', 'matchMedia', 'addEventListener']) Object.defineProperty(globalThis, name, { get() { throw new Error('touched ' + name); }, configurable: true });
      const { createCheckout } = await import(${JSON.stringify(new URL('../src/headless.ts', import.meta.url).href)});
      const answers = { session: { order: { id: '1', amount: 100, currency: 'KWD' }, status: 'open', methods: [{ id: 'knet', includes: [] }], testMode: true }, pay: { status: 'open', next: { type: 'redirect', url: 'https://pay.example' } }, status: { status: 'paid' } };
      let back; const opened = [];
      const client = createCheckout({ order: '1', endpoint: 'https://shop.example/api/checkout', waits: [0], fetch: async (url) => Response.json(answers[/checkout\\/(\\w+)/.exec(url)[1]]), platform: { leave: ({ url }) => opened.push(url), onReturn: (tell) => { back = tell; return () => {}; } } });
      await client.load(); await client.pay(); back(); await new Promise((done) => setTimeout(done, 20));
      process.stdout.write(JSON.stringify([opened, client.state.phase]));`;
    assert.equal(execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }), '[["https://pay.example"],"paid"]');
  });
});
