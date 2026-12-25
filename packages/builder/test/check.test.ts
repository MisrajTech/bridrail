import assert from 'node:assert/strict';
import { test } from 'node:test';
import { check, decode, encode, generate, merge, start, story, waysOf, type Design } from '../src/index.ts';
import { safeHtml } from '../src/html.ts';
import { PROVIDERS } from '../src/registry.ts';
import { designs } from './designs.ts';

const errors = (design: Design) => check(design).filter(({ level }) => level === 'error').map(({ path }) => path);
const paths = (change: object) => check(merge(start(), change)).map(({ path, level }) => `${level} ${path}`);

test('the starting design and the designs of the other tests have no errors', () => {
  assert.deepEqual(check(start()), []);
  for (const design of Object.values(designs)) assert.deepEqual(errors(design), []);
});

test('every issue speaks both languages', () => {
  const bad = merge(start(), {
    name: 'No Spaces', market: { currency: 'IQD', country: 'IQ', first: 'en' }, providers: ['tabby', 'telr', 'nobody', 'checkout', 'mock', 'mock'], mode: 'blocks', capture: 'later',
    layout: { blocks: [{ id: 'a', type: 'image' }, { id: 'a', type: 'button', src: 'javascript:alert(1)' }, { id: 'c', type: 'html', words: { en: '<script>x</script>' } }, { id: 'd', type: 'text', words: { en: 'x' }, ground: '#777777', ink: '#888888' }] },
    theme: { ink: '#eeeeee', accent: '#ffffff', font: '} body {' }, methods: { order: ['knet', 'cash'], split: { tabby: 1 }, card: 'here' }, messages: { en: { paid: 'x', nothing: 'x', pay: 'Pay' } }, asks: { address: true }, data: { views: [{ id: 'X', kind: 'table', title: {}, columns: ['secret'] }] },
  });
  const issues = check(bad);
  assert.ok(issues.length > 20);
  for (const { path, en, ar } of issues) { assert.match(ar, /[\u0621-\u064a]/, path); assert.doesNotMatch(en, /[\u0621-\u064a]|undefined/, path); assert.doesNotMatch(ar, /undefined/, path); }
});

test('what cannot work is an error, with the place it is at', () => {
  assert.deepEqual(errors(merge(start(), { providers: [] })), ['providers']);
  assert.deepEqual(errors(merge(start(), { providers: ['telr'] })), ['providers.0']);
  assert.deepEqual(errors(merge(start(), { providers: ['iyzico'] })), ['providers'], 'iyzico does not take riyals');
  assert.deepEqual(errors(merge(start(), { methods: { hidden: ['card'] } })), ['methods.hidden']);
  assert.deepEqual(errors(merge(start(), { mode: 'blocks', layout: { blocks: start().layout.blocks.filter(({ type }) => type !== 'pay') } })), ['layout.blocks']);
  assert.deepEqual(errors(merge(start(), { name: 'x', theme: { font: `sk_live_${'a'.repeat(20)}` } })), ['']);
  for (const nonsense of [null, 1, [], {}, { version: 1 }, { ...start(), layout: null }, { ...start(), providers: [{}] }, { ...start(), data: { views: [null] } }]) assert.ok(errors(nonsense as never).length > 0);
});

test('national networks, minimum needs and dinars are warnings', () => {
  assert.ok(paths({ market: { country: 'KW', currency: 'KWD' }, providers: ['tap'], methods: { order: ['mada'] } }).includes('warning methods.order.0'));
  assert.ok(paths({ providers: ['tabby'] }).includes('warning providers.0'));
  assert.ok(paths({ market: { country: 'OM', currency: 'IQD' }, providers: ['checkout'] }).includes('warning market.currency'));
  assert.ok(paths({ theme: { ground: '#ffffff', ink: '#cccccc' } }).includes('warning theme.ink'));
});

test('the ways to pay are those of the SDK', async () => {
  const { Payments } = await import('bridrail-fintech');
  const { discoverMethods } = await import('bridrail-fintech-checkout/server');
  const credentials: Record<string, Record<string, string>> = { moyasar: { secretKey: 'sk_test_x' }, tap: { secretKey: 'sk_test_x' }, tabby: { secretKey: 'sk_test_x', merchantCode: 'x', region: 'SA' }, paylink: { secretKey: 'x', apiId: 'x' }, hyperpay: { accessToken: 'x', entityId: 'x', madaEntityId: 'x' } };
  const place = { line1: 'x', city: 'x', postalCode: '12211', country: 'SA' };
  for (const providers of [['moyasar'], ['tap', 'moyasar'], ['moyasar', 'tabby'], ['paylink'], ['hyperpay', 'tabby']]) {
    const payments = new Payments({ providers: Object.fromEntries(providers.map((id) => [id, { credentials: credentials[id]! }])) });
    const request = { amount: 24900, currency: 'SAR', country: 'SA', reference: 'x', returnUrl: 'https://shop.example/r', customer: { firstName: 'x', lastName: 'x', email: 'x@example.com', phone: '+966500000000', registeredAt: '2025-01-01' }, billing: place, shipping: place, items: [{ name: 'x', quantity: 1, unitAmount: 24900, category: 'x' }] };
    const real = (await discoverMethods(payments, request)).map(({ id, includes }) => [id, [...includes].sort()]);
    assert.deepEqual(waysOf(merge(start(), { providers })).map(({ id, includes }) => [id, [...includes].sort()]), real, providers.join());
  }
});

test('a link gives the same design back, and nonsense gives nothing', () => {
  for (const design of Object.values(designs)) assert.deepEqual(decode(encode(design)), design);
  assert.equal(decode('%%%'), undefined);
  assert.equal(({} as { polluted?: boolean }).polluted, merge({} as { polluted?: boolean }, JSON.parse('{"__proto__": {"polluted": true}}')).polluted);
});

test('markup from a design cannot become a script', () => {
  assert.equal(safeHtml('<p>Hi <a href="https://x.example/?a=1&b=2" onclick="x()">there</a></p>'), '<p>Hi <a href="https://x.example/?a=1&amp;b=2">there</a></p>');
  for (const attack of ['<img src=x onerror=alert(1)>', '<script>alert(1)</script>', '<a href="javascript:alert(1)">x</a>', '<a href=\' javascript:alert(1)\'>x</a>', '<svg/onload=alert(1)>', '<p style="x" onmouseover="x">', '</div></main><iframe src=x>', '<a href="data:text/html,x">', '<<b>script>', '<a href="https://x.example/&quot; onclick=&quot;x">x</a>']) {
    const safe = safeHtml(attack);
    assert.doesNotMatch(safe, /<(?!\/?(?:p|b|a|div|br|hr)\b)|<[^>]*\son\w+=|href="(?!https?:|\/)/i, attack);
  }
  assert.equal(safeHtml('</div>text'), 'text', 'nothing is closed that was not opened here');
});

test('the story: each step is a possible design, and is made into code', () => {
  assert.equal(story.length, 5);
  let design = start();
  for (const { patch, ask, did } of story) {
    design = merge(design, patch);
    assert.deepEqual(errors(design), []);
    assert.ok(generate(design).files.length > 10);
    for (const words of [ask, did]) { assert.match(words.ar, /[\u0621-\u064a]/); assert.ok(words.en); }
  }
  assert.equal(design.stack.server, 'laravel');
  assert.deepEqual(waysOf(design).map(({ id }) => id), ['card', 'tabby']);
  assert.ok(waysOf(design)[0]!.includes.includes('mada') && waysOf(design)[0]!.includes.includes('apple_pay'));
});

test('no provider is missing a name, and planned ones have no variables', () => {
  assert.equal(PROVIDERS.filter(({ planned }) => !planned).length, 17);
  for (const { name, planned, credentials } of PROVIDERS) assert.ok(name && (planned ? credentials.length === 0 : credentials.length > 0));
});
