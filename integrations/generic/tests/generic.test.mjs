// The kit for any system, against the real gateway: node --test integrations/generic/tests/generic.test.mjs
import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startTestGateway } from '../../testing/gateway.mjs';
import { decimal, journal, toCsv } from '../journal.mjs';
import { shopify } from '../hosted/shopify-paid.mjs';
import { createRelay } from '../relay.mjs';
import { targets } from '../targets.mjs';
import { verify } from '../verify.mjs';

const accounts = { clearing: '1150', receivable: '1200', fees: '6100', bank: '1010', inputTax: '1410' };
const write = journal(accounts);
const listen = (server) => new Promise((done) => { server.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${server.address().port}`)); });

test('entries balance, on whole minor units', () => {
  const paid = write.payment({ id: 'tap:1', transactionId: 'tap:t1', provider: 'tap', status: 'succeeded', amount: 1250, currency: 'KWD', reference: 'A-1' }, '2026-12-24T22:00:00Z');
  assert.deepEqual([paid.id, paid.date, paid.lines.map(({ account, debitText, creditText }) => [account, debitText, creditText])], ['payment:tap:t1', '2026-12-24', [['1150', '1.250', '0.000'], ['1200', '0.000', '1.250']]]);
  const fee = write.fee({ id: 'f1', amount: 200, tax: 30, currency: 'SAR' });
  assert.deepEqual(fee.lines.map(({ debit, credit }) => debit - credit), [200, 30, -230]);
  assert.equal(write.settlement({ id: 's1', amount: 14770, currency: 'SAR' }).lines[0].account, '1010');
  for (const wrong of [() => write.payment({ id: 'x', status: 'authorized', amount: 1, currency: 'SAR' }), () => write.refund({ id: 'x', status: 'pending', amount: 1, currency: 'SAR' }), () => write.fee({ id: 'x', amount: 1.5, currency: 'SAR' }), () => write.fee({ id: 'x', amount: 1, currency: 'XXX' }), () => journal({}).settlement({ id: 'x', amount: 5, currency: 'SAR' })]) assert.throws(wrong);
  assert.equal(decimal(-5, 'SAR'), '-0.05');
});

test('a spreadsheet runs nothing from a reference', () => {
  const csv = toCsv([write.settlement({ id: 's2', amount: 100, currency: 'SAR', reference: '=HYPERLINK("http://x")' })]);
  assert.match(csv, /"'=HYPERLINK\(""http:\/\/x""\)"/);
  assert.equal(csv.trim().split('\r\n').length, 3);
});

test('each accounting system gets its own shape', () => {
  const entry = write.settlement({ id: 's3', amount: 14770, currency: 'SAR', date: '2026-12-24' });
  const zoho = targets.zohoBooks({ token: 't', organization: '1' }, entry);
  assert.deepEqual([zoho.url, zoho.body.status, zoho.body.line_items.map(({ debit_or_credit: side, amount }) => [side, amount])], ['https://www.zohoapis.com/books/v3/journals?organization_id=1', 'draft', [['debit', 147.7], ['credit', 147.7]]]);
  const xero = targets.xero({ token: 't', tenant: 'x' }, entry);
  assert.deepEqual([xero.headers['idempotency-key'], xero.body.ManualJournals[0].JournalLines.map(({ LineAmount }) => LineAmount)], ['settlement:s3', [147.7, -147.7]]);
  const qbo = targets.quickBooks({ token: 't', company: '9' }, entry, 'k');
  assert.deepEqual([qbo.url.endsWith('/v3/company/9/journalentry?requestid=k'), qbo.body.Line.map((line) => line.JournalEntryLineDetail.PostingType)], [true, ['Debit', 'Credit']]);
});

test('the relay: genuine only, true only, once only, and everybody gets it', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'relay-'));
  const gateway = await startTestGateway({ provider: 'moyasar' });
  const got = { shop: [], erp: [], fail: 0, cut: 0 };
  const place = (list) => createServer(async (request, response) => {
    let body = ''; for await (const part of request) body += part;
    list.push({ body, headers: request.headers });
    if (list === got.erp && got.cut > 0) { got.cut -= 1; request.socket.destroy(); return; }
    if (list === got.erp && got.fail > 0) { got.fail -= 1; response.writeHead(500).end(); return; }
    response.writeHead(200).end();
  });
  const servers = [place(got.shop), place(got.erp)];
  const [shop, erp] = await Promise.all(servers.map(listen));
  const settings = (more) => ({ gateway: gateway.url, key: gateway.key, secret: gateway.secret, accounts, forward: [shop], books: [{ type: 'json', name: 'erp', url: `${erp}/journal`, token: 't' }], csv: join(folder, 'journal.csv'), state: join(folder, 'state.jsonl'), ...more });
  let relay = createRelay(settings());
  await gateway.control('forward', { url: await listen(relay) });
  t.after(async () => { for (const server of [relay, ...servers]) { server.closeAllConnections(); server.close(); } await gateway.close(); rmSync(folder, { recursive: true, force: true }); });

  const call = async (path, body) => (await fetch(`${gateway.url}${path}`, { ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), headers: { authorization: `Bearer ${gateway.key}` } })).json();
  const payment = await call('/v1/payments', { amount: 15000, currency: 'SAR', reference: 'A-1', description: 'x', returnUrl: 'https://shop.example/r' });
  const event = { id: 'e1', type: 'payment.succeeded', provider: 'moyasar', payment: { id: payment.id, reference: 'A-1', status: 'succeeded', amount: 999999, currency: 'SAR' } };
  assert.equal((await gateway.control('event', { event, forged: true })).status, 401);
  assert.equal((await gateway.control('event', { event, old: true })).status, 401);
  assert.equal(got.shop.length, 0, 'nobody hears of a forged one');
  assert.equal((await gateway.control('event', { event })).body, '{"result":"nothing_to_book"}', 'the event says paid, and the gateway knows better');
  assert.equal(got.erp.length, 0);

  // The customer pays, and the accounting system is down for the first delivery.
  got.shop.length = 0; got.fail = 1;
  await gateway.control('customer', { url: payment.nextAction.url });
  for (let tries = 0; tries < 80 && got.erp.length < 2; tries += 1) await new Promise((done) => { setTimeout(done, 50); });
  assert.equal(got.erp.length, 2, 'delivered again, because the first was not accepted');
  const [first, second] = got.erp.map(({ body, headers }) => [JSON.parse(body).id, headers['idempotency-key']]);
  assert.deepEqual(first, second, 'with the same key');
  const entry = JSON.parse(got.erp[1].body);
  assert.deepEqual([entry.reference, entry.lines[0].debit], ['A-1', 15000], 'the amount the gateway names, not the event');
  assert.equal(got.shop.length, 1, 'the shop had accepted it, and is not asked twice');
  assert.ok(verify(Buffer.from(got.shop[0].body), got.shop[0].headers['x-bridrail-signature'], gateway.secret), 'and can check the signature itself');
  await gateway.control('event', { event: { ...event, id: 'e2' } });
  assert.equal(got.erp.length, 2, 'another event about the same payment is the same entry');

  // A restart remembers.
  relay.closeAllConnections(); relay.close();
  relay = createRelay(settings());
  await gateway.control('forward', { url: await listen(relay) });
  await gateway.control('event', { event: { ...event, id: 'e3' } });
  assert.equal(got.erp.length, 2);
  const refund = await call(`/v1/payments/${encodeURIComponent(payment.id)}/refunds`, { amount: 5000 });
  await gateway.control('event', { event: { id: 'e4', type: 'refund.succeeded', provider: 'moyasar', refund: { ...refund } } });
  assert.deepEqual([JSON.parse(got.erp.at(-1).body).kind, JSON.parse(got.erp.at(-1).body).lines[0]].map((x) => x.debit ?? x), ['refund', 5000]);
  const lines = readFileSync(join(folder, 'journal.csv'), 'utf8').trim().split('\r\n');
  assert.equal(lines.length, 5, 'a heading, and two lines for each of two entries');

  // A system without keys, whose answer is lost: a person has to look before anything is sent again.
  relay.closeAllConnections(); relay.close();
  const zoho = got.erp.length;
  relay = createRelay(settings({ state: join(folder, 'other.jsonl'), csv: undefined, forward: [], books: [{ type: 'zohoBooks', token: 't', organization: '1', base: erp }] }));
  await gateway.control('forward', { url: await listen(relay) });
  got.cut = 1;
  assert.equal((await gateway.control('event', { event: { ...event, id: 'e5' } })).status, 502);
  assert.equal((await gateway.control('event', { event: { ...event, id: 'e6' } })).status, 502);
  assert.equal(got.erp.length, zoho + 1, 'sent once, and never again by itself');
});

test('the check in n8n is the same check', async () => {
  const code = readFileSync(new URL('../n8n/verify.js', import.meta.url), 'utf8');
  const secret = 'a-secret-of-24-characters', body = Buffer.from('{"id":"e","type":"payment.succeeded"}'), t = Math.floor(Date.now() / 1000);
  const run = (signature) => new (Object.getPrototypeOf(async () => {}).constructor)('$input', '$env', 'require', 'Buffer', code).call({ helpers: { getBinaryDataBuffer: async () => body } }, { first: () => ({ json: { headers: { 'x-bridrail-signature': signature } } }) }, { WEBHOOK_FORWARD_SECRET: secret }, () => crypto, Buffer);
  const good = `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
  assert.deepEqual(await run(good), [{ json: { id: 'e', type: 'payment.succeeded' } }]);
  await assert.rejects(run(good.replace(/.$/, (c) => (c === '0' ? '1' : '0'))), /Not genuine/);
  await assert.rejects(run(undefined), /Not genuine/);
  for (const file of ['n8n/build.mjs', 'postman/build.mjs']) execFileSync(process.execPath, [fileURLToPath(new URL(`../${file}`, import.meta.url)), '--check']);
});

test('Shopify hears "paid" for the right amount only', async () => {
  const state = { status: 'PENDING', marked: 0 };
  const shop = shopify({ shop: 'x.myshopify.com', token: 't', fetch: async (_, { body }) => {
    const { query } = JSON.parse(body);
    if (query.startsWith('mutation')) { state.marked += 1; state.status = 'PAID'; return Response.json({ data: { orderMarkAsPaid: { order: {}, userErrors: [] } } }); }
    return Response.json({ data: { order: { displayFinancialStatus: state.status, totalOutstandingSet: { shopMoney: { amount: '150.00', currencyCode: 'SAR' } } } } });
  } });
  const minor = (text) => Math.round(Number(text) * 100);
  assert.equal(await shop.paid('gid://shopify/Order/1', { status: 'succeeded', amount: 100, currency: 'SAR' }, minor), 'mismatch');
  assert.equal(await shop.paid('gid://shopify/Order/1', { status: 'authorized', amount: 15000, currency: 'SAR' }, minor), 'mismatch');
  assert.equal(await shop.paid('gid://shopify/Order/1', { status: 'succeeded', amount: 15000, currency: 'SAR' }, minor), 'paid');
  assert.equal(await shop.paid('gid://shopify/Order/1', { status: 'succeeded', amount: 15000, currency: 'SAR' }, minor), 'already');
  assert.equal(state.marked, 1);
});
