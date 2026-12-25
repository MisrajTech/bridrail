// One test for each problem that was found in the first candidate, by the number it has in the list of issues.
// They use prepared answers: they show what this library does, and not what a provider does.
import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { createCipheriv } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Engine } from '../src/engine.ts';
import { PaymentError } from '../src/errors.ts';
import { createGateway } from '../src/gateway/server.ts';
import { MemoryIdempotencyStore, Payments, isPaid, type Connector, type PaymentsOptions, type ProviderPayment } from '../src/index.ts';
import { McpServer, serveStdio } from '../src/mcp.ts';
import { OPERATOR, type Grant } from '../src/policy.ts';
import { FileState } from '../src/state.ts';
import { connectorLoaders } from '../src/registry.ts';
import { declineReason, splitPhone } from '../src/util.ts';
import { Readable, Writable } from 'node:stream';

const code = (work: Promise<unknown>) => work.then(() => 'done', (error: unknown) => (error instanceof PaymentError ? error.code : String(error)));
const audit = { append: async () => {} };
const limits = { SAR: { perTransaction: 1_000_000, perDay: 10_000_000, countPerDay: 100 } };
const folders: string[] = [];
const folder = () => { const path = mkdtempSync(join(tmpdir(), 'fr-issue-')); folders.push(path); return path; };
after(() => { for (const path of folders) rmSync(path, { recursive: true, force: true }); });
type Fetch = (url: string, init: RequestInit) => Promise<Response>;
const using = (provider: string, credentials: Record<string, string>, fetch: Fetch, options: Partial<PaymentsOptions> = {}) =>
  new Payments({ provider, credentials, fetch: fetch as typeof globalThis.fetch, sleep: async () => {}, ...options });
const tapKey = { secretKey: 'sk_test_12345678' };

/** HyperPay: the page and the money movement have different ids, and a refunded payment looks like a paid one. */
function hyperpay(options: Partial<PaymentsOptions> = {}) {
  const state = { sent: 0, answer: 'yes' as 'yes' | 'lost' | 'no' };
  const paid = { result: { code: '000.100.110' }, id: '8ac9', paymentType: 'DB', amount: '100.00', currency: 'SAR', merchantTransactionId: 'web-1' };
  const fetch: Fetch = async (_, init) => {
    if (init.method !== 'POST') return Response.json(paid);
    state.sent += 1;
    if (state.answer === 'lost') throw new DOMException('timed out', 'TimeoutError');
    return Response.json({ ...paid, id: `rf${state.sent}`, ...(state.answer === 'no' ? { result: { code: '800.100.151', description: 'refused' } } : {}) });
  };
  return { state, payments: using('hyperpay', { accessToken: 'token-123456', entityId: 'e1' }, fetch, options) };
}
const [page, movement] = ['hyperpay:default.CHK1', 'hyperpay:default.pay_8ac9'];
const order = { amount: 10000, currency: 'SAR' };

describe('B2: one payment has one total of refunds', () => {
  const agent: Grant = { id: 'agent', allow: ['read', 'refund_payment'], limits };
  it('whichever of its two ids is used, by an agent', async () => {
    const { state, payments } = hyperpay();
    const engine = new Engine({ payments, policy: { grants: [agent] }, audit });
    const { id, transactionId } = await engine.call('get_payment', { paymentId: page }, engine.grant('agent'));
    assert.deepEqual([id, transactionId], [page, movement]);
    assert.equal(await code(engine.call('refund_payment', { paymentId: id, amount: 10000 }, engine.grant('agent'))), 'done');
    assert.equal(await code(engine.call('refund_payment', { paymentId: transactionId, amount: 10000 }, engine.grant('agent'))), 'invalid_request');
    assert.equal(state.sent, 1);
  });
  it('whoever asks: the operator and the application count as well', async () => {
    const { state, payments } = hyperpay();
    const engine = new Engine({ payments, policy: { grants: [agent] }, audit });
    await payments.refund({ paymentId: page, amount: 4000 });
    await engine.call('refund_payment', { paymentId: movement, amount: 5000 }, OPERATOR);
    assert.equal(await code(engine.call('refund_payment', { paymentId: page, amount: 1001 }, engine.grant('agent'))), 'invalid_request');
    assert.equal(await code(payments.refund({ paymentId: page, amount: 1001 })), 'invalid_request');
    assert.equal((await payments.refund({ paymentId: page })).amount, 1000, 'what is left');
    assert.equal(await code(payments.refund({ paymentId: page })), 'invalid_request');
    assert.equal(state.sent, 3);
  });
  it('also when two ask at once', async () => {
    const { state, payments } = hyperpay();
    const both = await Promise.all([page, movement].map((paymentId) => code(payments.refund({ paymentId, amount: 6000 }))));
    assert.deepEqual(both.sort(), ['done', 'invalid_request']);
    assert.equal(state.sent, 1);
  });
  it('on several servers, also with a store that can only claim, put and delete', async () => {
    const records = new Map<string, string>();
    const store = () => ({
      claim: async (key: string, record: object) => { await null; const had = records.get(key); if (had) return JSON.parse(had); records.set(key, JSON.stringify(record)); return undefined; },
      put: async (key: string, record: object) => { await null; records.set(key, JSON.stringify(record)); },
      delete: async (key: string) => { await null; records.delete(key); },
    });
    const servers = Array.from({ length: 6 }, () => hyperpay({ store: store() }));
    const results = await Promise.all(servers.map(({ payments }, at) => code(payments.refund({ paymentId: at % 2 ? page : movement, amount: 3000 }))));
    assert.equal(results.filter((result) => result === 'done').length, 3);
    assert.equal(servers.reduce((sum, { state }) => sum + state.sent, 0), 3);
    assert.equal((await hyperpay({ store: store() }).payments.retrieve(page)).status, 'partially_refunded');
  });
  it('and it survives a restart where the engine has a durable state', async () => {
    const path = folder();
    const start = () => { const { state, payments } = hyperpay(); const files = new FileState(path); return { state, payments, engine: new Engine({ payments, policy: { grants: [agent] }, state: files, audit: files }) }; };
    await start().engine.call('refund_payment', { paymentId: page, amount: 10000 }, OPERATOR);
    const next = start();
    assert.equal(await code(next.engine.call('refund_payment', { paymentId: movement, amount: 1 }, next.engine.grant('agent'))), 'invalid_request');
    assert.equal(isPaid(await next.payments.retrieve(page), order), false);
    assert.equal(next.state.sent, 0);
  });
  it('keeps what was refunded before the engine was made', async () => {
    const { payments } = hyperpay();
    await payments.refund({ paymentId: page });
    const files = new FileState(folder());
    const engine = new Engine({ payments, policy: { grants: [agent] }, state: files, audit: files });
    assert.equal(await code(engine.call('refund_payment', { paymentId: movement, amount: 1 }, engine.grant('agent'))), 'invalid_request');
  });
});

describe('B2: a refund whose answer was lost', () => {
  it('counts as sent, under a new key too, until a person has settled it', async () => {
    const { state, payments } = hyperpay();
    state.answer = 'lost';
    assert.equal(await code(payments.refund({ paymentId: page, idempotencyKey: 'a' })), 'ambiguous_outcome');
    state.answer = 'yes';
    await assert.rejects(payments.refund({ paymentId: movement, idempotencyKey: 'b' }), (error: PaymentError) => error.code === 'invalid_request' && /resolveRefund/.test(error.message));
    assert.equal(state.sent, 1);
    const unsure = await payments.retrieve(page);
    assert.equal(unsure.status, 'unknown', 'HyperPay does not say whether money went back, so nobody knows');
    assert.equal(isPaid(unsure, order), false);

    await payments.resolveRefund({ paymentId: movement, happened: false });
    assert.equal(isPaid(await payments.retrieve(page), order), true);
    assert.equal((await payments.refund({ paymentId: page, idempotencyKey: 'c' })).status, 'succeeded');
    assert.equal(isPaid(await payments.retrieve(page), order), false);
  });
  it('becomes a refund when the person found it', async () => {
    const { state, payments } = hyperpay();
    state.answer = 'lost';
    await code(payments.refund({ paymentId: page, amount: 4000, idempotencyKey: 'a' }));
    await payments.resolveRefund({ paymentId: page, happened: true });
    const payment = await payments.retrieve(page);
    assert.deepEqual([payment.status, payment.amountRefunded], ['partially_refunded', 4000]);
  });
  it('makes room again when it certainly did not happen', async () => {
    const { state, payments } = hyperpay();
    state.answer = 'no';
    assert.equal(await code(payments.refund({ paymentId: page })), 'declined');
    state.answer = 'yes';
    assert.equal(await code(payments.refund({ paymentId: page })), 'done');
  });
});

describe('B6: a payment that was given back is not paid', () => {
  it('for every provider that does not say so itself', async () => {
    for (const id of ['paytabs', 'clickpay', 'hyperpay', 'iyzico', 'myfatoorah', 'thawani', 'alrajhi']) {
      assert.equal((await connectorLoaders[id]!()).default.capabilities.reportsRefunds, false, id);
    }
    const fetch: Fetch = async (_, init) => { const body = JSON.parse(String(init.body)); return Response.json({ tran_ref: body.tran_type === 'refund' ? 'R1' : 'T1', cart_id: 'o1', cart_currency: 'SAR', cart_amount: body.cart_amount ?? '100.00', payment_result: { response_status: 'A' } }); };
    const payments = using('paytabs', { serverKey: 'server-key', profileId: '1', region: 'SA' }, fetch);
    assert.equal(isPaid(await payments.retrieve('paytabs:T1'), order), true);
    await payments.refund({ paymentId: 'paytabs:T1', amount: 2500 });
    const part = await payments.retrieve('paytabs:T1');
    assert.deepEqual([part.status, part.amountRefunded, isPaid(part, order)], ['partially_refunded', 2500, false]);
    await payments.refund({ paymentId: 'paytabs:T1' });
    const all = await payments.retrieve('paytabs:T1');
    assert.deepEqual([all.status, all.amountRefunded, isPaid(all, order)], ['refunded', 10000, false]);
  });
  it('also when the refund was made in the dashboard and its webhook came here', async () => {
    const connector = { ...(await connectorLoaders['paytabs']!()).default };
    let refund: { id: string; status: 'succeeded' | 'failed'; amount: number; currency: string; paymentId: string; raw: object } = { id: 'R9', status: 'succeeded', amount: 10000, currency: 'SAR', paymentId: 'T1', raw: {} };
    connector.verifyWebhook = async () => ({ id: `e-${refund.status}`, refund, raw: {} });
    const payments = using('paytabs', { serverKey: 'server-key', profileId: '1', region: 'SA' }, async () => Response.json({ tran_ref: 'T1', cart_id: 'o1', cart_currency: 'SAR', cart_amount: '100.00', payment_result: { response_status: 'A' } }), { connectors: [connector] });
    const receive = () => payments.webhooks.handle({ body: '{}', headers: {} }, () => {});
    await receive(); await receive();
    const payment = await payments.retrieve('paytabs:T1');
    assert.deepEqual([payment.status, payment.amountRefunded], ['refunded', 10000]);
    refund = { ...refund, status: 'failed' };
    await receive();
    assert.equal((await payments.retrieve('paytabs:T1')).status, 'succeeded', 'it failed after all');
  });
  it('says so in a webhook that arrives late', async () => {
    const payments = new Payments({ provider: 'mock' });
    const payment = await payments.create({ ...order, reference: 'o1' });
    await payments.refund({ paymentId: payment.id });
    const { signMockWebhook } = await import('../src/connectors/mock.ts');
    const body = JSON.stringify({ id: 'e1', paymentId: payment.id });
    assert.equal((await payments.webhooks.verify({ body, headers: signMockWebhook(body) })).type, 'payment.refunded');
  });
  it('and a payment that says it was returned in part is not paid, whatever its status is', () => {
    assert.equal(isPaid({ status: 'succeeded', ...order, amountRefunded: 1 }, order), false);
    assert.equal(isPaid({ status: 'succeeded', ...order, amountRefunded: 0 }, order), true);
  });
});

describe('B3 and B19: the flags of the command line', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const directory = folder();
  const config = join(directory, 'production.json');
  const noNetwork = join(directory, 'fetch.mjs');
  writeFileSync(config, JSON.stringify({ provider: 'moyasar', environment: 'production' }));
  writeFileSync(noNetwork, 'globalThis.fetch = async (url) => { console.log(`[contacted ${url}]`); return Response.json({ id: "i1", status: "initiated", amount: 100, currency: "SAR", url: "https://x.example" }); };');
  const cli = (...args: string[]) => {
    const { stdout, stderr, status } = spawnSync(process.execPath, ['--no-warnings', '--import', noNetwork, join(root, 'src/cli.ts'), ...args], { encoding: 'utf8', input: '', env: { PATH: process.env['PATH'], HOME: directory, BRIDRAIL_STATE: join(directory, 'state'), MOYASAR_SECRET_KEY: 'sk_live_12345678' } });
    return { said: stdout + stderr, contacted: stdout.includes('[contacted'), status };
  };
  const pay = (reference: string) => ['create-payment', '--amount', '100', '--currency', 'SAR', '--reference', reference, '--config', config];
  it('executes in production only for --yes and --yes=true', () => {
    for (const no of [['--yes=false'], ['--yes', 'no'], ['--yes', 'false'], ['--yes=no'], ['--yes=0'], ['--yes='], ['--yes=maybe'], ['--yes', '--yes=false'], []]) {
      const { contacted, status, said } = cli(...pay('p1'), ...no);
      assert.deepEqual([contacted, status], [false, 1], `${no.join(' ')}: ${said}`);
    }
    for (const yes of [['--yes'], ['--yes=true']]) assert.equal(cli(...pay(`p-${yes[0]}`), ...yes).contacted, true, yes[0]);
  });
  it('does not take the word after a flag that has no value for its value', () => {
    const { contacted, status } = cli('--yes', ...pay('p2'));
    assert.deepEqual([contacted, status], [true, 0]);
    assert.match(cli('--help', 'create-payment').said, /--amount/);
  });
  it('refuses a word it does not know instead of paying without it', () => {
    const { contacted, status } = cli(...pay('p3'), 'extra', '--yes');
    assert.deepEqual([contacted, status], [false, 1]);
  });
});

describe('bridrail sandbox', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const env = { PATH: process.env['PATH'], HOME: folder() };
  it('starts the practice providers, with a dashboard and the settings of a shop', async () => {
    const running = spawn(process.execPath, ['--no-warnings', join(root, 'src/cli.ts'), 'sandbox', '--port', '0', '--shop', 'http://localhost:3000'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    try {
      let said = '';
      const url = await new Promise<string>((done, no) => {
        running.stdout.on('data', (chunk) => { said += String(chunk); const found = /Dashboard\s+(http:\S+)[^]*Ctrl\+C/.exec(said)?.[1]; if (found) done(found); });
        running.stderr.on('data', (chunk) => no(new Error(String(chunk)))); running.on('exit', () => no(new Error(`it stopped: ${said}`)));
      });
      assert.match(said, /localhost:3000\/api\/checkout\/webhook/);
      const page = await fetch(url);
      assert.equal(page.status, 200);
      assert.match(await page.text(), /<!doctype html>/i);
    } finally { running.kill(); }
  });
  it('explains itself, and refuses what it does not know', () => {
    const cli = (...args: string[]) => { const { stdout, stderr, status } = spawnSync(process.execPath, ['--no-warnings', join(root, 'src/cli.ts'), ...args], { encoding: 'utf8', env, timeout: 10_000 }); return { said: stdout + stderr, status }; };
    for (const args of [['sandbox', '--help'], ['help', 'sandbox'], ['--help', 'sandbox']]) assert.match(cli(...args).said, /--webhook-delay/, args.join(' '));
    assert.match(cli('--help').said, /^ {2}sandbox /m);
    assert.deepEqual([cli('sandbox', '--port', 'x').status, cli('sandbox', '--nonsense').status], [1, 1]);
  });
});

describe('B4: phone numbers', () => {
  // ITU-T, "List of ITU-T Recommendation E.164 assigned country codes", position on 15 December 2016, Operational Bulletin 1114.
  const assigned = `1 7 20 27 30 31 32 33 34 36 39 40 41 43 44 45 46 47 48 49 51 52 53 54 55 56 57 58 60 61 62 63 64 65 66 81 82 84 86 90 91 92 93 94 95 98
    211 212 213 216 218 220 221 222 223 224 225 226 227 228 229 230 231 232 233 234 235 236 237 238 239 240 241 242 243 244 245 246 247 248 249 250 251 252 253 254 255 256 257 258
    260 261 262 263 264 265 266 267 268 269 290 291 297 298 299 350 351 352 353 354 355 356 357 358 359 370 371 372 373 374 375 376 377 378 380 381 382 383 385 386 387 388 389 420 421 423
    500 501 502 503 504 505 506 507 508 509 590 591 592 593 594 595 596 597 598 599 670 672 673 674 675 676 677 678 679 680 681 682 683 685 686 687 688 689 690 691 692
    800 808 850 852 853 855 856 870 878 880 881 882 883 886 888 960 961 962 963 964 965 966 967 968 970 971 972 973 974 975 976 977 979 991 992 993 994 995 996 998`.split(/\s+/);
  it('are split by every country code that the ITU has assigned, and by no other', () => {
    for (let number = 1; number <= 999; number += 1) {
      const digits = String(number);
      const owner = assigned.find((known) => `${digits}5551234`.startsWith(known));
      assert.equal(splitPhone(`+${digits}5551234`)?.countryCode, owner, `+${digits}`);
    }
    assert.deepEqual(splitPhone('+6834002'), { countryCode: '683', number: '4002' }, 'Niue has four digits');
  });
  it('let customers from everywhere pay with Tap', async () => {
    const tap = new Payments({ provider: 'tap', credentials: tapKey });
    for (const phone of ['+639171234567', '+8801712345678', '+9779812345678', '+94712345678', '+6281234567890', '+4915123456789', '+33612345678', '+61412345678', '+966501234567']) {
      const { accepted, problem } = await tap.simulate({ amount: 1000, currency: 'SAR', reference: 'o1', returnUrl: 'https://s.example', customer: { firstName: 'A', phone } });
      assert.equal(accepted, true, `${phone}: ${String(problem?.['message'])}`);
    }
  });
});

describe('B5 and B16: what a restricted grant may learn', () => {
  const setup = (refund: object = {}) => {
    const fetch: Fetch = async (url) => Response.json(url.includes('/refunds/') ? { id: 're_other', status: 'REFUNDED', amount: 9999, currency: 'SAR', charge_id: 'chg_other', ...refund }
      : url.includes('paytabs') ? { tran_ref: 'T1', cart_currency: 'SAR', cart_amount: '777.00', payment_result: { response_status: 'A' } }
        : url.includes('secret') ? { id: 'chg_secret', status: 'FAILED', amount: 10, currency: 'SAR', reference: { order: 'secret-1' } }
          : { id: 'chg_mine', status: 'CAPTURED', amount: 10, currency: 'SAR', reference: { order: 'web-1' } });
    const payments = new Payments({ providers: { tap: { credentials: tapKey }, paytabs: { credentials: { serverKey: 'server-key', profileId: '1', region: 'SA' } } }, fetch: fetch as typeof globalThis.fetch });
    const engine = new Engine({ payments, policy: { grants: [{ id: 'a', allow: ['read', 'refund_payment'], limits, providers: ['tap'], referencePrefix: 'web-' }, { id: 'b', allow: ['read'], referencePrefix: 'web-' }] }, audit });
    return { payments, call: (name: string, input: object, grant = 'a') => engine.call(name, input, grant === 'operator' ? OPERATOR : engine.grant(grant)) };
  };
  it('no refund of another payment, and none at another provider', async () => {
    const { call, payments } = setup();
    assert.equal(await code(call('get_refund', { paymentId: 'tap:chg_mine', refundId: 'tap:re_other' })), 'permission_denied');
    for (const grant of ['a', 'b']) assert.equal(await code(call('get_refund', { paymentId: 'tap:chg_mine', refundId: 'paytabs:T1' }, grant)), 'permission_denied', grant);
    assert.equal((await call('get_refund', { paymentId: 'tap:chg_mine', refundId: 'tap:re_other' }, 'operator'))['paymentId'], 'tap:chg_other', 'whoever may see it is told whose it is');
    assert.equal(await code(payments.retrieveRefund({ id: 'paytabs:T1', paymentId: 'tap:chg_mine' })), 'invalid_request');
  });
  it('its own refund', async () => {
    const { call } = setup({ charge_id: 'chg_mine' });
    assert.equal((await call('get_refund', { paymentId: 'tap:chg_mine', refundId: 'tap:re_other' }))['paymentId'], 'tap:chg_mine');
  });
  it('nothing where the provider does not say whose refund it is, unless it was made here', async () => {
    const { call } = setup({ charge_id: undefined });
    assert.equal(await code(call('get_refund', { paymentId: 'tap:chg_mine', refundId: 'tap:re_other' })), 'permission_denied');
    const connector: Connector = { ...(await connectorLoaders['mock']!()).default, id: 'quiet', retrieveRefund: async (id) => ({ id, status: 'succeeded', raw: {} }) };
    const quiet = new Payments({ provider: 'quiet', connectors: [connector] });
    const { id: paymentId } = await quiet.create({ ...order, reference: 'web-1' });
    const { id } = await quiet.refund({ paymentId, amount: 100 });
    assert.equal((await quiet.retrieveRefund({ id, paymentId }, { sure: true })).status, 'succeeded');
    assert.equal(await code(quiet.retrieveRefund({ id: 'quiet:other', paymentId }, { sure: true })), 'permission_denied');
  });
  it('not the state of somebody else\'s payment, by simulating or by trying a change', async () => {
    const { call } = setup();
    assert.equal(await code(call('get_payment', { paymentId: 'tap:chg_secret' })), 'permission_denied');
    assert.equal(await code(call('simulate_change', { change: 'refund', paymentId: 'tap:chg_secret' })), 'permission_denied');
    assert.equal(await code(call('refund_payment', { paymentId: 'tap:chg_secret' })), 'permission_denied');
  });
});

describe('B7 and B8: the circuit breaker', () => {
  it('opens for a provider that loses every payment, also when its searches work', async () => {
    for (const [provider, credentials, currency] of [['moyasar', tapKey, 'SAR'], ['myfatoorah', { apiToken: 'token-123456', country: 'KW' }, 'KWD'], ['thawani', { secretKey: 'key-123456', publishableKey: 'p' }, 'OMR']] as [string, Record<string, string>, string][]) {
      const payments = using(provider, credentials, async (url, init) => { if (init.method === 'POST' && /v3\/payments|invoices|checkout\/session/.test(url)) throw new DOMException('t', 'TimeoutError'); return Response.json({ IsSuccess: false, Message: 'No data' }, { status: url.includes('reference') ? 404 : 200 }); });
      for (let i = 0; i < 6; i += 1) await payments.create({ amount: 1000, currency, reference: `o${i}`, returnUrl: 'https://s.example' }).catch(() => {});
      assert.equal((await payments.describe(provider)).health.state, 'open', provider);
    }
  });
  it('lets one payment through after the pause, not all that wait', async () => {
    let now = 0; let down = true; let sent = 0;
    const payments = using('moyasar', tapKey, async () => { sent += 1; await null; if (down) throw Object.assign(new TypeError('x'), { cause: { code: 'ECONNREFUSED' } }); return Response.json({ id: 'i1', status: 'initiated', amount: 1000, currency: 'SAR', url: 'https://x.example' }); }, { now: () => now });
    const create = (reference: string) => code(payments.create({ amount: 1000, currency: 'SAR', reference }));
    for (let i = 0; i < 5; i += 1) await create(`a${i}`);
    now += 31_000; sent = 0;
    const waiting = await Promise.all(Array.from({ length: 20 }, (_, i) => create(`b${i}`)));
    assert.equal(sent, 1);
    assert.ok(waiting.every((result) => result === 'provider_unavailable'));
    now += 31_000; down = false;
    assert.equal((await Promise.all(Array.from({ length: 20 }, (_, i) => create(`c${i}`)))).filter((result) => result === 'done').length, 1);
    assert.equal(await create('d'), 'done');
  });
  it('sends those that wait to the next provider', async () => {
    let now = 0; let broken = 0;
    const flaky: Connector = { ...(await connectorLoaders['mock']!()).default, id: 'flaky', create: async (_, context) => { broken += 1; await null; throw context.fail(undefined, 'down', { code: 'provider_unavailable' }); } };
    const payments = new Payments({ providers: { flaky: {}, mock: {} }, connectors: [flaky], now: () => now, maxRetries: 0, sleep: async () => {} });
    const create = (reference: string) => payments.create({ ...order, reference });
    for (let i = 0; i < 5; i += 1) await create(`a${i}`);
    now += 31_000; broken = 0;
    const all = await Promise.all(Array.from({ length: 10 }, (_, i) => create(`b${i}`)));
    assert.ok(all.every(({ provider }) => provider === 'mock'));
    assert.equal(broken, 1);
  });
});

describe('B9: the store in memory', () => {
  const first = (options: ConstructorParameters<typeof MemoryIdempotencyStore>[0]) => {
    let made = 0;
    const payments = using('moyasar', tapKey, async () => Response.json({ id: `i${made += 1}`, status: 'initiated', amount: 1000, currency: 'SAR', url: 'https://x.example' }), options ? { store: new MemoryIdempotencyStore(options) } : {});
    return (key: string) => payments.create({ amount: 1000, currency: 'SAR', reference: key, idempotencyKey: key });
  };
  it('still knows a key after ten thousand others', async () => {
    const create = first(undefined);
    const { id } = await create('first');
    for (let i = 0; i < 10_000; i += 1) await create(`o${i}`);
    assert.equal((await create('first')).id, id);
  });
  it('says so, once, when it has to forget a key that still counted', async (t) => {
    const said = t.mock.method(console, 'warn', () => {});
    const create = first({ maxEntries: 3 });
    for (let i = 0; i < 6; i += 1) await create(`o${i}`);
    assert.equal(said.mock.callCount(), 1);
    assert.match(String(said.mock.calls[0]!.arguments[0]), /maxEntries/);
  });
});

describe('B10 and R4: webhook ids', () => {
  it('two events without an id are two events, and a repeat of one is a repeat', async () => {
    const payments = using('moyasar', { ...tapKey, webhookSecret: 'hook-secret' }, async (url) => Response.json({ id: url.split('/').at(-1), status: 'paid', amount: 1000, currency: 'SAR', metadata: { reference: url.split('/').at(-1) } }));
    const handled: string[] = [];
    const receive = async (id: string) => (await payments.webhooks.handle({ headers: {}, body: JSON.stringify({ type: 'payment_paid', secret_token: 'hook-secret', data: { id } }) }, () => handled.push(id))).duplicate;
    assert.deepEqual([await receive('p1'), await receive('p2'), await receive('p1')], [false, false, true]);
    assert.deepEqual(handled, ['p1', 'p2']);
  });
  it('MyFatoorah and iyzico: a genuine webhook with an invented id is still the same one', async () => {
    const { hmacBase64, hmacHex } = await import('../src/util.ts');
    const { myfatoorahSignedText } = await import('../src/connectors/myfatoorah.ts');
    const fatoorah = using('myfatoorah', { apiToken: 'token-123456', country: 'KW', webhookSecret: 'hook-secret' }, async () => Response.json({ IsSuccess: true, Data: { InvoiceId: 7, InvoiceStatus: 'Paid', InvoiceValue: 1, CustomerReference: 'o1' } }));
    const ids = await Promise.all(['a', 'b'].map(async (Reference) => {
      const event = { Event: { Name: 'PAYMENT_STATUS_CHANGED', Reference }, Data: { Invoice: { Id: '7', Status: 'PAID', ExternalIdentifier: 'o1' }, Transaction: { Status: 'SUCCESS', PaymentId: '77' } } };
      return (await fatoorah.webhooks.verify({ body: JSON.stringify(event), headers: { 'myfatoorah-signature': hmacBase64('sha256', 'hook-secret', myfatoorahSignedText(event)) } })).id;
    }));
    assert.equal(ids[0], ids[1]);
    const iyzico = using('iyzico', { apiKey: 'public-half', secretKey: 'secret-half' }, async () => Response.json({ status: 'success', paymentStatus: 'SUCCESS', fraudStatus: 1, paymentId: '9', price: 1, currency: 'TRY', basketId: 'o1' }));
    const again = await Promise.all(['a', 'b'].map(async (iyziReferenceCode) => {
      const event = { iyziEventType: 'CHECKOUT_FORM_AUTH', iyziPaymentId: '9', paymentConversationId: 'o1', status: 'SUCCESS', iyziReferenceCode };
      return (await iyzico.webhooks.verify({ body: JSON.stringify(event), headers: { 'x-iyz-signature-v3': hmacHex('sha256', 'secret-half', `secret-half${event.iyziEventType}9o1SUCCESS`) } })).id;
    }));
    assert.equal(again[0], again[1]);
  });
});

describe('B11: what a simulation shows', () => {
  it('is the payment, not the login before it', async () => {
    const paylink = new Payments({ provider: 'paylink', credentials: { secretKey: 'secret-key-1', apiId: 'APP_1' } });
    const { accepted, wouldSend } = await paylink.simulate({ ...order, reference: 'o1', returnUrl: 'https://s.example', customer: { firstName: 'A', phone: '+966501234567' } });
    assert.equal(accepted, true);
    assert.equal(wouldSend!.url, 'https://restpilot.paylink.sa/api/addInvoice');
    assert.equal((wouldSend!.body as { amount: number }).amount, 100);
  });
  it('can be read where the body itself is encrypted', async () => {
    const alrajhi = new Payments({ provider: 'alrajhi', credentials: { tranportalPassword: 'password', tranportalId: 'id', resourceKey: 'k'.repeat(32) } });
    const { wouldSend } = await alrajhi.simulate({ ...order, reference: 'o1', returnUrl: 'https://s.example' });
    assert.equal((wouldSend!.body as { amt: string }).amt, '100.00');
    assert.ok(!JSON.stringify(wouldSend).includes('password'));
  });
});

describe('B12: card numbers', () => {
  const payments = new Payments({ provider: 'mock' });
  const accepted = async (extra: object) => (await payments.simulate({ ...order, reference: 'o', ...extra })).accepted;
  it('are refused wherever text goes', async () => {
    for (const extra of [{ reference: '4111111111111111' }, { reference: '4111-1111-1111-1111' }, { description: 'card 4111 1111 1111 1111 cvv 123' }, { customer: { firstName: '5555555555554444' } }, { items: [{ name: 'gift 378282246310005', quantity: 1, unitAmount: 1 }] }, { billing: { line1: '4111111111111111' } }]) assert.equal(await accepted(extra), false, JSON.stringify(extra));
    const { id } = await payments.create({ ...order, reference: 'o' });
    assert.equal(await code(payments.refund({ paymentId: id, reason: 'back to 4111111111111111' })), 'invalid_request');
  });
  it('are not seen in order numbers, times, phones and addresses of pages', async () => {
    for (const extra of [{ reference: 'order-4111111111111111' }, { reference: '1766534400000' }, { reference: '4111111111111112' }, { description: 'Order 20261224000017' }, { customer: { phone: '+4915112345678' } }, { returnUrl: 'https://s.example/r?o=4111111111111111' }]) assert.equal(await accepted(extra), true, JSON.stringify(extra));
  });
});

describe('B13, B18, B20 and B21: the gateway', () => {
  const key = 'a-long-enough-gateway-key';
  const run = async (test: (ask: (path: string, init?: RequestInit) => Promise<Response>) => Promise<void>) => {
    const server = createGateway({ payments: new Payments({ providers: { mock: {}, moyasar: { credentials: tapKey } } }), apiKey: key, allowedOrigins: ['https://shop.example'] });
    await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
    try { await test((path, init) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, init)); } finally { server.close(); server.closeAllConnections(); }
  };
  const authorization = `Bearer ${key}`;
  it('lets the pages of an allowed website in, and no others', () => run(async (ask) => {
    const preflight = await ask('/v1/payments', { method: 'OPTIONS', headers: { origin: 'https://shop.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' } });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://shop.example');
    assert.match(preflight.headers.get('access-control-allow-headers')!, /authorization/i);
    for (const headers of [{ authorization }, {}] as Record<string, string>[]) assert.equal((await ask('/v1/providers', { headers: { ...headers, origin: 'https://shop.example' } })).headers.get('access-control-allow-origin'), 'https://shop.example');
    const stranger = await ask('/v1/providers', { headers: { authorization, origin: 'https://evil.example' } });
    assert.deepEqual([stranger.status, stranger.headers.get('access-control-allow-origin')], [403, null]);
    assert.equal((await ask('/v1/providers', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } })).status, 403);
  }));
  it('uses the Idempotency-Key header only where there is such a thing', () => run(async (ask) => {
    const headers = { authorization, 'idempotency-key': 'k', 'content-type': 'application/json' };
    const made = await ask('/v1/payments', { method: 'POST', headers, body: JSON.stringify({ ...order, reference: 'o1' }) });
    const { id } = await made.json() as { id: string };
    assert.equal(made.status, 201);
    assert.equal((await ask(`/v1/payments/${encodeURIComponent(id)}`, { headers })).status, 200);
    assert.equal((await ask('/v1/reconciliations', { method: 'POST', headers, body: JSON.stringify({ payments: [{ paymentId: id, ...order }] }) })).status, 200);
  }));
  it('does not tell a stranger which providers there are', () => run(async (ask) => {
    for (const path of ['foo', 'tap']) {
      const answer = await ask(`/v1/webhooks/${path}`, { method: 'POST', body: '{}' });
      assert.equal(answer.status, 404);
      assert.doesNotMatch(await answer.text(), /moyasar|mock/);
    }
  }));
  it('answers a batch of MCP messages, which revision 2025-03-26 asks for', () => run(async (ask) => {
    const batch = [{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }, { jsonrpc: '2.0', id: 2, method: 'tools/list' }];
    const answer = await ask('/mcp', { method: 'POST', headers: { authorization }, body: JSON.stringify(batch) });
    assert.equal(answer.status, 200);
    assert.deepEqual((await answer.json() as { id: number }[]).map(({ id }) => id), [1, 2]);
    assert.equal((await ask('/mcp', { method: 'POST', headers: { authorization }, body: '[]' })).status, 400);
    assert.equal((await ask('/mcp', { method: 'POST', headers: { authorization }, body: JSON.stringify([batch[1]]) })).status, 202);
  }));
  it('and the same on standard input', async () => {
    const lines: string[] = [];
    const engine = new Engine({ payments: new Payments({ provider: 'mock' }) });
    await serveStdio(engine, OPERATOR, Readable.from(['[{"jsonrpc":"2.0","id":1,"method":"ping"},{"jsonrpc":"2.0","id":2,"method":"ping"}]\n']), new Writable({ write(chunk, _, done) { lines.push(String(chunk)); done(); } }));
    assert.deepEqual(JSON.parse(lines.join('')), [{ jsonrpc: '2.0', id: 1, result: {} }, { jsonrpc: '2.0', id: 2, result: {} }]);
    assert.ok(new McpServer(engine));
  });
});

describe('B14: Al Rajhi refunds', () => {
  it('are read with the words that payments are read with', async () => {
    const key = 'k'.repeat(32);
    const seal = (value: object) => { const cipher = createCipheriv('aes-256-cbc', key, 'PGKEYENCDECIVSPC'); return Buffer.concat([cipher.update(JSON.stringify([value])), cipher.final()]).toString('hex'); };
    const refund = (result: string) => {
      let asked = 0;
      const payments = using('alrajhi', { tranportalPassword: 'password', tranportalId: 'id', resourceKey: key }, async () => Response.json([{ status: '1', trandata: seal((asked += 1) > 1 ? { result, errorText: 'refused' } : { result: 'CAPTURED', amt: '100.00', trackId: 'o-1a2b3c4d', transId: '9' }) }]));
      return payments.refund({ paymentId: 'alrajhi:10000.o-1a2b3c4d' }).then(({ status }) => status, (error: PaymentError) => error.code);
    };
    assert.deepEqual([await refund('NOT CAPTURED'), await refund('NOT_CAPTURED'), await refund('CAPTURED'), await refund('PENDING'), await refund('SOMETHING NEW')], ['declined', 'declined', 'succeeded', 'pending', 'unknown']);
  });
});

describe('B17: why a card was refused', () => {
  it('reads the three digits of mada, and trusts words before them', () => {
    const cases: [string, string][] = [['116', 'insufficient_funds'], ['101', 'expired_card'], ['111', 'wrong_details'], ['117', 'wrong_details'], ['119', 'not_allowed'], ['120', 'not_allowed'], ['121', 'limit'], ['123', 'limit'], ['100', 'refused'], ['208', 'refused'], ['51', 'insufficient_funds']];
    for (const [given, reason] of cases) assert.equal(declineReason(given, 'Declined'), reason, given);
    assert.equal(declineReason('101', 'Insufficient funds'), 'insufficient_funds');
  });
});

describe('B24 and B25: when an answer is lost', () => {
  const create = (takes: number, answers: number) => {
    let now = 0; let sent = 0; const keys = new Set<unknown>();
    const payments = using('tap', tapKey, async (_, init) => {
      sent += 1; keys.add(JSON.parse(String(init.body)).reference.idempotent);
      if (sent >= answers) return Response.json({ id: 'chg_1', status: 'INITIATED', amount: 15, currency: 'KWD', transaction: { url: 'https://pay.example' } });
      now += takes; throw new DOMException('timed out', 'TimeoutError');
    }, { now: () => now });
    return payments.create({ amount: 15000, currency: 'KWD', reference: 'o1', returnUrl: 'https://s.example', customer: { firstName: 'A', email: 'a@s.example' } }).then(({ status }) => status, (error: PaymentError) => error.code).then((result) => ({ result, sent, keys: keys.size }));
  };
  it('a provider that knows the key gets the same request once more after a timeout', async () => {
    assert.deepEqual(await create(20_000, 2), { result: 'requires_action', sent: 2, keys: 1 });
    assert.deepEqual(await create(20_000, 9), { result: 'ambiguous_outcome', sent: 2, keys: 1 });
    assert.deepEqual(await create(1000, 3), { result: 'requires_action', sent: 3, keys: 1 });
  });
  it('any other provider is never sent it again', async () => {
    const { state, payments } = hyperpay();
    state.answer = 'lost';
    await code(payments.refund({ paymentId: page }));
    assert.equal(state.sent, 1);
  });
  it('a simulation says what will really happen', async () => {
    const say = async (provider: string, credentials: Record<string, string>, currency: string) => (await new Payments({ provider, credentials }).simulate({ amount: 1000, currency, reference: 'o1', returnUrl: 'https://s.example', customer: { firstName: 'A', email: 'a@s.example' } })).ifNoAnswer;
    assert.match((await say('tap', tapKey, 'SAR'))!, /once more after a timeout/);
    assert.match((await say('myfatoorah', { apiToken: 'token-123456', country: 'KW' }, 'KWD'))!, /can still use/);
  });
});

describe('answers that cannot be read', () => {
  it('a payment without an id is an error, and never an id with "undefined" in it', async () => {
    const create = (provider: string, extra: object = {}) => using(provider, tapKey, async () => Response.json({ status: 'initiated' })).create({ ...order, reference: 'o1', returnUrl: 'https://s.example', customer: { firstName: 'A', email: 'a@s.example' }, ...extra });
    for (const provider of ['moyasar', 'tap']) assert.equal(await code(create(provider)), 'ambiguous_outcome', provider);
    assert.equal(await code(using('moyasar', tapKey, async () => Response.json({ status: 'paid' })).retrieve('moyasar:inv_1')), 'provider_error');
  });
  it('a change that was accepted with an answer nobody can read is not "nothing happened"', async () => {
    const mock = (await connectorLoaders['mock']!()).default;
    const odd: Connector = { ...mock, id: 'odd', refund: async (_, context) => { const response = await context.http({ url: 'https://odd.example', mutation: true, json: {} }); throw context.fail(response, 'gave an odd answer'); } };
    const payments = new Payments({ provider: 'odd', connectors: [odd], fetch: (async () => Response.json({})) as typeof fetch });
    const { id } = await payments.create({ ...order, reference: 'o1' });
    await assert.rejects(payments.refund({ paymentId: id, idempotencyKey: 'k' }), (error: PaymentError) => error.outcome === 'unknown');
    assert.equal(await code(payments.refund({ paymentId: id, idempotencyKey: 'k' })), 'ambiguous_outcome');
  });
});

describe('D1, D2 and D3', () => {
  const live = (options: Partial<PaymentsOptions> = {}) => using('moyasar', { secretKey: 'sk_live_12345678' }, async () => Response.json({ id: 'i1', status: 'initiated', amount: 1000, currency: 'SAR', url: 'https://x.example' }), { environment: 'production', ...options });
  const request = { amount: 1000, currency: 'SAR', reference: 'o1' };
  it('D1: real money with the store in memory is warned about, once', async (t) => {
    const said = t.mock.method(console, 'warn', () => {});
    const payments = live();
    await payments.create(request); await payments.create(request);
    await payments.refund({ paymentId: 'moyasar:inv_i1' }).catch(() => {});
    assert.equal(said.mock.callCount(), 1);
    assert.match(String(said.mock.calls[0]!.arguments[0]), /`store`/);
  });
  it('D1: not in the sandbox, with a store, or when it was chosen', async (t) => {
    const said = t.mock.method(console, 'warn', () => {});
    await new Payments({ provider: 'mock' }).create(request);
    await live({ store: new FileState(folder()) }).create(request);
    await live({ store: new MemoryIdempotencyStore() }).create(request);
    const adopted = live(); const files = new FileState(folder());
    await new Engine({ payments: adopted, state: files }).call('create_payment', request, OPERATOR);
    assert.equal(said.mock.callCount(), 0);
  });
  it('D2: doctor does not take a placeholder for a key', async () => {
    const root = fileURLToPath(new URL('../', import.meta.url));
    const doctor = (value: string) => new Promise<{ status: number; said: string }>((done) => {
      execFile(process.execPath, ['--no-warnings', join(root, 'src/cli.ts'), 'doctor'], { cwd: folder(), env: { PATH: process.env['PATH'], HOME: folder(), MOYASAR_SECRET_KEY: value } }, (error, stdout) => done({ status: error ? 1 : 0, said: stdout }));
    });
    const [ready, ...placeholders] = await Promise.all([`sk_test_${'Ab3dEf6h'.repeat(5)}`, 'sk_test_...', 'sk_test_…', '<your key>', 'YOUR_SECRET_KEY', 'sk_test_xxxxxxxxxxxx', 'changeme'].map(doctor));
    assert.equal(ready!.status, 0, ready!.said);
    for (const { status, said } of placeholders) { assert.equal(status, 1, said); assert.match(said, /placeholder/); }
  });
  it('D3: two part refunds at Moyasar have two ids', async () => {
    let refunded = 0;
    const payments = using('moyasar', tapKey, async (url, init) => {
      if (url.endsWith('/refund')) refunded += JSON.parse(String(init.body)).amount;
      return Response.json({ id: 'p1', status: refunded ? 'refunded' : 'paid', amount: 10000, refunded, currency: 'SAR', metadata: { reference: 'o1' } });
    });
    const [one, two] = [await payments.refund({ paymentId: 'moyasar:pay_p1', amount: 1000 }), await payments.refund({ paymentId: 'moyasar:pay_p1', amount: 1000 })];
    assert.notEqual(one.id, two.id);
    assert.ok(one.id.startsWith('moyasar:pay_p1'));
  });
});

describe('a void that gives money back', () => {
  it('counts like a refund', async () => {
    const paid: ProviderPayment = { id: 'p', transactionId: 'p', status: 'succeeded', amount: 10000, currency: 'SAR', raw: {} };
    const mock = (await connectorLoaders['mock']!()).default;
    let sent = 0;
    const forgetful: Connector = { ...mock, id: 'forgetful', retrieve: async () => paid, void: async () => { sent += 1; return { ...paid, status: 'voided' }; }, refund: async ({ amount }) => { sent += 1; return { id: 'r', status: 'succeeded', amount, raw: {} }; } };
    const make = () => new Payments({ provider: 'forgetful', connectors: [forgetful] });
    const voided = make();
    await voided.void('forgetful:p');
    assert.equal(await code(voided.refund({ paymentId: 'forgetful:p' })), 'invalid_request');
    assert.equal((await voided.retrieve('forgetful:p')).status, 'voided');
    const refunded = make();
    await refunded.refund({ paymentId: 'forgetful:p', amount: 100 });
    assert.equal(await code(refunded.void('forgetful:p')), 'invalid_request');
    assert.equal(sent, 2);
  });
});
