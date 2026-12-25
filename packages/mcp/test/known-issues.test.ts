// Shows with the packed SDK what the tools warn of, and that what was mended is not warned of any more.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPaid, Payments } from 'bridrail-fintech';
import { priceText } from 'bridrail-fintech-checkout';
import { HIDES_REFUNDS } from '../src/known-issues.ts';
import { getPrompt, prompts } from '../src/prompts.ts';
import { createServer } from '../src/server.ts';
import { FRAMEWORKS, TASKS } from '../src/integrations.ts';
import { fixtures, ok } from './helpers.ts';

const ids = async (provider: string): Promise<string[]> => (await ok('get_provider', { provider })).provider.knownIssues.map(({ id }: { id: string }) => id);

test('what 0.2.0 mended is not warned of: phones, dinars, refunds counted twice', async () => {
  const tap = new Payments({ provider: 'tap', credentials: { secretKey: 'sk_test_placeholder' } });
  const { accepted } = await tap.simulate({ amount: 1000, currency: 'SAR', reference: 'o1', returnUrl: 'https://s.example', customer: { firstName: 'A', phone: '+639171234567' } });
  assert.equal(accepted, true);
  assert.deepEqual(await ids('tap'), ['key-forgotten']);
  assert.equal(priceText(15000, 'IQD', 'en').label, '15.000 Iraqi dinars');
  const simulated = await ok('simulate_payment', { amount: 15000, currency: 'IQD' });
  assert.equal(simulated.displayAmount, 'IQD 15.000');
  const limits = { SAR: { perTransaction: 1, perDay: 1, countPerDay: 1 } };
  const { valid, findings } = await ok('validate_config', { kind: 'policy', config: { grants: [{ id: 'a', allow: ['read', 'refund_payment'], limits, approvalAbove: { SAR: 0 } }], approvers: [{ name: 'amal' }] } });
  assert.equal(valid, true);
  assert.doesNotMatch(JSON.stringify(findings), /defect/);
});

test('seven providers go on saying "paid": the SDK knows its own refunds, and only those', async () => {
  for (const id of HIDES_REFUNDS) assert.ok((await ids(id)).includes('refund-not-reported'), id);
  for (const id of ['moyasar', 'tap', 'tabby']) assert.ok(!(await ids(id)).includes('refund-not-reported'), id);
  const fetch = (async (_url: string, init: RequestInit) => {
    const refund = JSON.parse(String(init.body)).tran_type === 'refund';
    return Response.json({ tran_ref: refund ? 'R1' : 'T1', cart_id: 'o1', cart_currency: 'SAR', cart_amount: '100.00', payment_result: { response_status: 'A' } });
  }) as typeof globalThis.fetch;
  const fresh = () => new Payments({ provider: 'paytabs', credentials: { serverKey: 'placeholder', profileId: '1', region: 'SA' }, fetch });
  const payments = fresh();
  await payments.refund({ paymentId: 'paytabs:T1' });
  assert.equal(isPaid(await payments.retrieve('paytabs:T1'), { amount: 10000, currency: 'SAR' }), false);
  assert.equal(isPaid(await fresh().retrieve('paytabs:T1'), { amount: 10000, currency: 'SAR' }), true, 'another client with another store');
});

test('a key is forgotten after a day and by a new client, and every connector says so', async () => {
  let made = 0;
  let clock = Date.now();
  const fetch = (async () => Response.json({ id: `i${made += 1}`, status: 'initiated', amount: 1000, currency: 'SAR', url: 'https://x.example', metadata: {} })) as unknown as typeof globalThis.fetch;
  const fresh = () => new Payments({ provider: 'moyasar', credentials: { secretKey: 'placeholder' }, fetch, now: () => clock });
  const create = (payments: Payments) => payments.create({ amount: 1000, currency: 'SAR', reference: 'o1', idempotencyKey: 'o1/payment-1' });
  const payments = fresh();
  const first = await create(payments);
  assert.equal((await create(payments)).id, first.id);
  assert.notEqual((await create(fresh())).id, first.id, 'a restart');
  clock += 25 * 3600_000;
  assert.notEqual((await create(payments)).id, first.id, 'a day later');
  for (const { id, status } of fixtures.providers) if (status !== 'Planned') assert.ok((await ids(id)).includes('key-forgotten'), id);
});

test('policies: a warning that repeats are recognised for a day only', async () => {
  const { findings } = await ok('validate_config', { kind: 'policy', config: { grants: [{ id: 'a', allow: ['create_payment'], limits: { SAR: { perTransaction: 1, perDay: 1, countPerDay: 1 } } }] } });
  assert.match(JSON.stringify(findings), /24 hours/);
});

test('a rule with an amount and no currency gets a warning', async () => {
  const { findings } = await ok('validate_config', { config: { environment: 'sandbox', providers: { moyasar: {} }, routing: { rules: [{ when: { minAmount: 50000 }, providers: ['moyasar'] }] } } });
  assert.match(JSON.stringify(findings), /SAR 500\.00 and KWD 50\.000/);
});

test('no answer says that the packages are not on npm, and no command names a package of somebody else', async () => {
  const said = [JSON.stringify(fixtures.pages), JSON.stringify(fixtures.releases), ...prompts.map((prompt) => getPrompt(prompt.name, Object.fromEntries(prompt.arguments.filter(({ required }) => required).map(({ name }) => [name, name === 'code' ? 'no_route' : 'tap'])), fixtures).messages[0]!.content.text)];
  for (const lang of ['en', 'ar']) {
    for (const { code } of fixtures.errors) said.push(JSON.stringify(await ok('explain_error', { code, lang })));
    for (const task of TASKS) for (const framework of FRAMEWORKS) said.push(JSON.stringify(await ok('generate_integration', { task, framework, lang, providers: ['mock', 'tap'] })));
  }
  said.push(JSON.stringify(await ok('validate_config', { config: { providers: { mock: {} } } })), JSON.stringify((createServer(fixtures) as unknown as { _instructions: string })._instructions));
  for (const text of said) {
    assert.ok(!/(?:not (?:yet )?|nothing )on npm|on npm yet|not registered on npm|غير مسجّل على npm|لم تُنشر على npm/i.test(text), text.match(/.{0,60}(?:on|على) npm.{0,60}/)?.[0]);
    // Without --no-install npx may download, so what follows has to be one of our packages. The rules name the wrong ones.
    for (const [whole, name] of text.replaceAll(/(?:Never|Do not write|ولا تكتب) \\*`npx bridrail(?:-mcp)?\\*`/g, '').matchAll(/\bnpx (?:-y |--yes )?(bridrail[\w-]*)/g)) assert.ok(['bridrail-fintech', 'bridrail-fintech-checkout', 'bridrail-fintech-mcp'].includes(name!), whole);
  }
});
