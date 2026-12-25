// One test for each problem that was found in the first candidate of the checkout, by its number in the list of issues.
// What needs a browser is in `issues.mjs`.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { knownCurrencies, toDecimal } from 'bridrail-fintech/browser';
import { Payments } from 'bridrail-fintech';
import { priceText } from '../src/currency.ts';
import { speak } from '../src/messages.ts';
import { checkoutRoute, type CheckoutOrder } from '../src/server.ts';
import { contrast, tokens } from '../src/theme.ts';

const plain = (text: string) => text.replace(/[^\d.]/g, '').replace(/^\.+|\.+$/g, '');

describe('B1: a price is what will be charged', () => {
  it('in every currency that a payment can have, in both languages', () => {
    assert.ok(knownCurrencies.length > 20 && knownCurrencies.includes('IQD'));
    for (const currency of knownCurrencies) for (const locale of ['en', 'ar']) for (const minor of [15000, 1, 12345678]) {
      const charged = toDecimal(minor, currency);
      const { label, major, minor: rest } = priceText(minor, currency, locale);
      const { money, spoken, number } = speak(locale);
      for (const shown of [label, major + rest, money(minor, currency), spoken(minor, currency), number(minor, currency)]) assert.equal(plain(shown), charged, `${currency} ${locale}: ${shown}`);
    }
  });
});

describe('B15: words on a colour can be read', () => {
  it('however the colour is written', (t) => {
    const said = t.mock.method(console, 'warn', () => {});
    for (const [accent, hex] of [['yellow', '#ffff00'], ['rgb(255, 255, 0)', '#ffff00'], ['rgb(100% 100% 0%)', '#ffff00'], ['hsl(60, 100%, 50%)', '#ffff00'], ['hsl(60deg 100% 50% / 1)', '#ffff00'], ['navy', '#000080'], ['#FF0', '#ffff00'], ['#ffff00ff', '#ffff00'], ['RGBA(0,0,128,1)', '#000080']] as const) {
      const made = tokens({ accent });
      assert.equal(made['--fr-on-accent'], tokens({ accent: hex })['--fr-on-accent'], accent);
      assert.ok(contrast(made['--fr-on-accent'], hex)! >= 4.5, accent);
      assert.ok((contrast(made['--fr-accent-ink'], made['--fr-surface']) ?? 0) >= 4.5, `${accent}: ${made['--fr-accent-ink']}`);
    }
    assert.equal(said.mock.callCount(), 0);
  });
  it('and a colour that nobody here can read is said to be one, once', (t) => {
    const said = t.mock.method(console, 'warn', () => {});
    for (let i = 0; i < 3; i += 1) assert.equal(tokens({ accent: 'var(--brand)' })['--fr-accent'], 'var(--brand)', 'it may still be right, so it is kept');
    assert.equal(said.mock.callCount(), 1);
    assert.match(String(said.mock.calls[0]!.arguments[0]), /var\(--brand\)/);
  });
});

describe('B6 and B23: asking the provider', () => {
  const SHOP = 'https://shop.example';
  const shop = (order: Partial<CheckoutOrder> = {}) => {
    let asked = 0; let created = 0; let state: 'initiated' | 'paid' = 'initiated';
    const fetch = async (_: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { tran_type?: string; tran_ref?: string };
      const answer = (extra: object) => Response.json({ cart_id: 'R-1', cart_currency: 'SAR', cart_amount: '100.00', ...extra });
      if (body.tran_type === 'refund') return answer({ tran_ref: 'REF1', payment_result: { response_status: 'A' } });
      if (body.tran_type) { created += 1; return answer({ tran_ref: `T${created}`, redirect_url: 'https://pay.example/1' }); }
      asked += 1;
      return answer({ tran_ref: body.tran_ref, ...(state === 'paid' ? { payment_result: { response_status: 'A' } } : { redirect_url: 'https://pay.example/1' }) });
    };
    const payments = new Payments({ provider: 'clickpay', credentials: { serverKey: 'server-key', profileId: '1' }, fetch: fetch as typeof globalThis.fetch });
    let now: CheckoutOrder = { amount: 10000, currency: 'SAR', ...order };
    const route = checkoutRoute(payments, { url: `${SHOP}/api/checkout`, resultUrl: () => `${SHOP}/done`, order: () => now, save: (_, { attempts, status }) => { now = { ...now, attempts, status }; } });
    const get = (path: string) => route(new Request(`${SHOP}/api/checkout/${path}?order=R-1`));
    const pay = async () => (await (await route(new Request(`${SHOP}/api/checkout/pay`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ order: 'R-1', method: 'card' }) }))).json()) as { status?: string; error?: string; next?: object };
    return { payments, get, pay, order: () => now, asked: () => asked, created: () => created, take: () => { state = 'paid'; }, forget: () => { asked = 0; } };
  };
  it('B6: an order whose money went back is refunded, also where the provider goes on calling it paid', async () => {
    const { payments, get, pay, order, take } = shop();
    await pay(); take(); await get('return');
    assert.equal(order().status, 'paid');
    await payments.refund({ paymentId: order().attempts![0]!.paymentId! });
    await get('status');
    assert.equal(order().status, 'refunded');
  });
  it('B23: coming back many times in a moment asks a few times, and the customer always gets to the result', async () => {
    const { get, pay, asked, forget, order } = shop();
    await pay(); forget();
    for (let i = 0; i < 50; i += 1) { const { status, headers } = await get('return'); assert.deepEqual([status, headers.get('location')], [303, 'https://shop.example/done']); }
    assert.ok(asked() <= 10, `${asked()} questions`);
    assert.equal(order().attempts![0]!.back, true);
  });
  it('B23: so does pressing "pay", which never goes on with an answer that is not fresh', async () => {
    const { get, pay, asked, created, forget, take } = shop();
    await pay(); forget();
    const answers = []; for (let i = 0; i < 50; i += 1) answers.push(await pay());
    assert.ok(asked() <= 10, `${asked()} questions`);
    assert.equal(created(), 1);
    assert.ok(answers.every(({ next, error }) => next || error === 'busy'));
    await get('return'); take();
    // The last answer that is remembered says "open". Paid by now, it must not lead to a second payment.
    assert.equal((await pay()).error, 'busy');
    assert.equal(created(), 1);
  });
});
