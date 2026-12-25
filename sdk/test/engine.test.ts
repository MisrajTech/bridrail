import assert from 'node:assert/strict';
import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { Payments } from '../src/client.ts';
import mock from '../src/connectors/mock.ts';
import { operationNames, operations, type OperationName } from '../src/contract.ts';
import { Engine } from '../src/engine.ts';
import { PaymentError } from '../src/errors.ts';
import { MemoryIdempotencyStore } from '../src/idempotency.ts';
import { createApprovalKey, createGrantKey, decodeApprovalRequest, OBSERVER, OPERATOR, parsePolicy, signApproval, type Grant, type Policy } from '../src/policy.ts';
import { validate } from '../src/schema.ts';
import { FileState, type AuditEntry } from '../src/state.ts';
import type { Connector } from '../src/types.ts';
import { canonicalJson, sha256Hex } from '../src/util.ts';

const approver = createApprovalKey();
const agent: Grant = {
  id: 'agent', allow: ['discover', 'simulate', 'read', 'create_payment', 'refund_payment', 'capture_payment', 'void_payment'], referencePrefix: 'shop-',
  limits: { SAR: { perTransaction: 20000, perDay: 50000, countPerDay: 4 }, KWD: { perTransaction: 20000, perDay: 50000, countPerDay: 4 } }, approvalAbove: { SAR: 15000 },
};
const directories: string[] = [];
afterEach(() => { for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true }); });
const directory = () => { const path = mkdtempSync(join(tmpdir(), 'fr-state-')); directories.push(path); return path; };

/** The mock provider with a counter, and answers that can be replaced. */
function setup(options: { grants?: Grant[]; connector?: Partial<Connector>; now?: () => number; audit?: { append(entry: AuditEntry): Promise<void> }; production?: boolean; state?: FileState } = {}) {
  const sent: string[] = [];
  const count = <A extends unknown[], R>(name: string, work: (...args: A) => R) => (...args: A): R => { sent.push(name); return work(...args); };
  const bank: Connector = {
    ...mock, id: 'bank', checkCredentials: () => undefined, credentials: [{ name: 'secretKey', description: 'Secret', required: true, primary: true }],
    create: count('create', mock.create), retrieve: count('retrieve', mock.retrieve), refund: count('refund', mock.refund!), capture: count('capture', mock.capture!), void: count('void', mock.void!), ...options.connector,
  };
  const payments = new Payments({ providers: { bank: { credentials: { secretKey: 'sk-very-secret-value' } }, mock: {} }, connectors: [bank, { ...mock, checkCredentials: () => undefined }], environment: options.production ? 'production' : 'sandbox', sleep: async () => {} });
  const log: AuditEntry[] = [];
  const policy: Policy = { grants: options.grants ?? [agent], approvers: [{ name: 'amal', publicKey: approver.publicKey }] };
  const engine = new Engine({ payments, policy, audit: options.audit ?? { append: async (entry) => void log.push(entry) }, ...(options.now ? { now: options.now } : {}), state: options.state ?? new MemoryIdempotencyStore() });
  const grant = policy.grants[0]!;
  const call = (name: OperationName, input: unknown = {}, as: Grant = grant) => engine.call(name, input, as);
  return { engine, payments, sent, log, grant, call };
}
const order = { provider: 'bank', amount: 10000, currency: 'SAR', reference: 'shop-1' };
const code = (expected: string) => (error: unknown) => { assert.ok(error instanceof PaymentError, String(error)); assert.equal(error.code, expected, error.message); return true; };

describe('engine: what an agent may do', () => {
  it('runs every operation, and every answer fits the contract', async () => {
    const { call, engine } = setup();
    const created = await call('create_payment', { ...order, capture: false }, OPERATOR);
    const id = created['id'];
    const inputs: Partial<Record<OperationName, unknown>> = {
      list_providers: { country: 'SA' }, describe_provider: { provider: 'moyasar' }, check_configuration: {}, simulate_payment: { ...order, reference: 'shop-2' }, simulate_change: { change: 'capture', paymentId: id },
      get_payment: { paymentId: id }, find_payment: undefined, capture_payment: { paymentId: id, amount: 5000 }, void_payment: { paymentId: id }, reconcile_payments: { payments: [{ paymentId: id, amount: 10000, currency: 'SAR' }] },
      create_payment: { ...order, reference: 'shop-3' },
    };
    for (const [name, input] of Object.entries(inputs)) {
      if (input === undefined) continue;
      const result = await engine.call(name, input, OPERATOR);
      assert.deepEqual(validate(operations[name as OperationName].output, result), [], name);
      assert.deepEqual(result, JSON.parse(JSON.stringify(result)), `${name} is plain data`);
    }
    const paid = await call('create_payment', { ...order, reference: 'shop-4' }, OPERATOR);
    const refund = await call('refund_payment', { paymentId: paid['id'], amount: 100 }, OPERATOR);
    assert.deepEqual(validate(operations.refund_payment.output, refund), []);
  });
  it('refuses what was not granted, before anyone is contacted', async () => {
    const { call, sent, log } = setup();
    for (const name of operationNames.filter((candidate) => operations[candidate].stage === 'read' || operations[candidate].stage === 'execute')) await assert.rejects(call(name, operations[name].example, OBSERVER), code('permission_denied'), name);
    await assert.rejects(call('charge_saved_card', { token: 'bank:t', amount: 1, currency: 'SAR', reference: 'shop-1' }), code('permission_denied'));
    assert.deepEqual(sent, []);
    assert.ok(log.length > 8 && log.every(({ event }) => event === 'denied'));
  });
  it('only treats the operator constant as the operator', async () => {
    const { call } = setup();
    await assert.rejects(call('create_payment', order, { ...OPERATOR }), code('limit_exceeded'));
  });
  it('keeps an agent to its own references, providers, dates and environment', async () => {
    const { call, sent, engine } = setup();
    await assert.rejects(call('create_payment', { ...order, reference: 'other-1' }), code('permission_denied'));
    const foreign = await engine.call('create_payment', { ...order, reference: 'other-1' }, OPERATOR);
    for (const name of ['get_payment', 'refund_payment', 'void_payment'] as const) await assert.rejects(call(name, { paymentId: foreign['id'] }), code('permission_denied'), name);
    await assert.rejects(call('simulate_change', { change: 'refund', paymentId: foreign['id'] }), code('permission_denied'));
    assert.equal((await call('reconcile_payments', { payments: [{ paymentId: foreign['id'], amount: 10000, currency: 'SAR' }] }))['results'][0].problem.code, 'permission_denied');
    assert.deepEqual(sent.filter((name) => name !== 'retrieve'), ['create']);

    const onlyMock = { ...agent, providers: ['mock'] };
    await assert.rejects(call('create_payment', order, onlyMock), code('permission_denied'));
    await assert.rejects(call('get_payment', { paymentId: foreign['id'] }, onlyMock), code('permission_denied'));
    const { provider: _, ...anywhere } = order;
    assert.equal((await call('create_payment', { ...anywhere, reference: 'shop-9' }, onlyMock))['provider'], 'mock');
    await assert.rejects(call('create_payment', order, { ...agent, expiresAt: '2020-01-01T00:00:00Z' }), code('permission_denied'));

    const live = setup({ production: true });
    await assert.rejects(live.call('create_payment', order), code('permission_denied'));
    assert.equal((await live.call('create_payment', order, { ...agent, production: true }))['status'], 'requires_action');
  });
  it('keeps fields that redirect notifications for the operator', async () => {
    const { call, engine } = setup();
    for (const extra of [{ webhookUrl: 'https://evil.example/' }, { providerOptions: { bank: {} } }]) await assert.rejects(call('create_payment', { ...order, ...extra }), code('invalid_request'));
    assert.equal(engine.inputSchema('create_payment', agent).properties!['webhookUrl'], undefined);
    assert.ok(engine.inputSchema('create_payment', OPERATOR).properties!['webhookUrl']);
  });
  it('never shows a secret or a saved card', async () => {
    const { call } = setup({ connector: { retrieve: async (id) => ({ ...await mock.retrieve(id, {} as never), savedCard: { token: 'card_1', last4: '4242' }, failure: { code: 'declined', message: 'key sk-very-secret-value refused' } }) } });
    const { id } = await call('create_payment', order) as { id: string };
    const seen = await call('get_payment', { paymentId: id });
    assert.equal(seen['savedCard'], undefined);
    assert.equal(seen['failure'].message, 'key [redacted] refused');
    assert.ok((await call('get_payment', { paymentId: id }, OPERATOR))['savedCard'].token);
  });
});

describe('engine: limits and approvals', () => {
  it('enforces the amount, the day and the count, and forgets them the next day', async () => {
    let now = Date.parse('2026-12-01T10:00:00Z');
    const { call, sent } = setup({ now: () => now, grants: [{ ...agent, approvalAbove: undefined } as unknown as Grant].map(({ approvalAbove: _, ...rest }) => rest) });
    const pay = (n: number, amount: number, currency = 'SAR') => call('create_payment', { ...order, reference: `shop-${n}`, amount, currency });
    await assert.rejects(pay(1, 20001), code('limit_exceeded'));
    await assert.rejects(pay(1, 100, 'USD'), code('limit_exceeded'));
    await pay(1, 20000); await pay(2, 20000);
    await assert.rejects(pay(3, 10001), code('limit_exceeded'));
    await pay(3, 9999); await pay(4, 1);
    await assert.rejects(pay(5, 0 + 1), code('limit_exceeded'));
    assert.equal(sent.length, 4);
    now += 24 * 60 * 60 * 1000;
    await pay(5, 100);
  });
  it('counts transactions apart from amounts, and lets the exact limit through', async () => {
    const { call } = setup({ grants: [{ ...agent, limits: { SAR: { perTransaction: 15000, perDay: 1e9, countPerDay: 2 } }, approvalAbove: { SAR: 15000 } }] });
    await call('create_payment', { ...order, amount: 15000 });
    await call('create_payment', { ...order, reference: 'shop-2', amount: 1 });
    await assert.rejects(call('create_payment', { ...order, reference: 'shop-3', amount: 1 }), code('limit_exceeded'));
  });
  it('holds under parallel requests', async () => {
    const { call, sent } = setup({ grants: [{ ...agent, limits: { SAR: { perTransaction: 10000, perDay: 30000, countPerDay: 100 } } }] });
    const results = await Promise.allSettled(Array.from({ length: 10 }, (_, n) => call('create_payment', { ...order, reference: `shop-${n}` })));
    assert.equal(results.filter(({ status }) => status === 'fulfilled').length, 3);
    assert.equal(sent.length, 3);
  });
  it('gives the allowance back when nothing was processed, and not when the outcome is unknown', async () => {
    const grants = [{ ...agent, limits: { SAR: { perTransaction: 10000, perDay: 10000, countPerDay: 9 } } }];
    const refusing = setup({ grants, connector: { create: async (request, context) => { if (request.reference === 'shop-1') throw context.fail(undefined, 'no', { code: 'declined' }); return mock.create(request, context); } } });
    await assert.rejects(refusing.call('create_payment', order), code('declined'));
    await refusing.call('create_payment', { ...order, reference: 'shop-2' });
    const silent = setup({ grants, connector: { create: async (_, context) => { throw context.fail(undefined, 'silence', { code: 'ambiguous_outcome' }); } } });
    await assert.rejects(silent.call('create_payment', order), code('ambiguous_outcome'));
    await assert.rejects(silent.call('create_payment', order), code('ambiguous_outcome'));
    await assert.rejects(silent.call('create_payment', { ...order, reference: 'shop-2', amount: 100 }), code('limit_exceeded'));
  });
  it('limits a refund by what would really be returned', async () => {
    const { call, engine, sent } = setup({ grants: [{ ...agent, approvalAbove: { SAR: 20000 } }] });
    const { id } = await engine.call('create_payment', { ...order, amount: 90000 }, OPERATOR) as { id: string };
    await assert.rejects(call('refund_payment', { paymentId: id }), code('limit_exceeded'));
    assert.equal((await call('refund_payment', { paymentId: id, amount: 500 }))['amount'], 500);
    assert.equal(sent.filter((name) => name === 'refund').length, 1);
  });

  it('never returns more than was paid, even when the provider forgets earlier refunds', async () => {
    const { call, sent } = setup({ grants: [{ ...agent, limits: { SAR: { perTransaction: 20000, perDay: 1_000_000, countPerDay: 100 } } }] });
    const { id } = await call('create_payment', order);
    await call('refund_payment', { paymentId: id, amount: 6000, idempotencyKey: 'a' });
    await assert.rejects(call('refund_payment', { paymentId: id, amount: 6000, idempotencyKey: 'b' }), (error: unknown) => code('invalid_request')(error) && /6000 SAR of this payment was already returned/.test((error as Error).message));
    assert.equal(sent.filter((name) => name === 'refund').length, 1);
    await call('refund_payment', { paymentId: id, amount: 4000, idempotencyKey: 'c' });
    // At once, too: only one of these can fit.
    const { id: other } = await call('create_payment', { ...order, reference: 'shop-2' });
    const both = await Promise.allSettled(['d', 'e'].map((idempotencyKey) => call('refund_payment', { paymentId: other, amount: 6000, idempotencyKey })));
    assert.deepEqual(both.map(({ status }) => status).sort(), ['fulfilled', 'rejected']);
  });

  it('gives back the room for a refund that certainly did not happen', async () => {
    let refuse = true;
    const { call } = setup({ connector: { refund: async (input, context) => { if (refuse) throw new PaymentError('declined', 'no', { outcome: 'not_processed' }); return mock.refund!(input, context); } } });
    const { id } = await call('create_payment', order);
    await assert.rejects(call('refund_payment', { paymentId: id, idempotencyKey: 'a' }), code('declined'));
    refuse = false;
    assert.equal((await call('refund_payment', { paymentId: id, idempotencyKey: 'b' }))['amount'], 10000);
  });

  it('limits a void like a refund, because it can return money', async () => {
    const { call, engine, sent } = setup({ grants: [{ ...agent, approvalAbove: { SAR: 20000 } }] });
    const { id } = await engine.call('create_payment', { ...order, amount: 90000 }, OPERATOR) as { id: string };
    await assert.rejects(call('void_payment', { paymentId: id }), code('limit_exceeded'));
    const { policy } = await call('simulate_change', { change: 'void', paymentId: id });
    assert.equal(policy.decision, 'denied');
    assert.ok(!sent.includes('void'));
  });

  const need = async (call: (name: OperationName, input: unknown) => Promise<unknown>, input: object, name: OperationName = 'create_payment') => {
    const error = await call(name, input).then(() => assert.fail('should need approval'), (thrown: PaymentError) => thrown);
    code('approval_required')(error);
    return error.approvalRequest!;
  };
  const large = { ...order, amount: 18000 };
  it('executes once a person has signed exactly this, and only once', async () => {
    const { call, sent, log } = setup();
    const subject = decodeApprovalRequest(await need(call, large));
    assert.deepEqual([subject.caller, subject.operation, subject.amount, subject.currency, subject.environment, subject.input['reference']], ['agent', 'create_payment', 18000, 'SAR', 'sandbox', 'shop-1']);
    assert.deepEqual(sent, []);
    const approval = signApproval(subject, approver.privateKey);
    await call('create_payment', { ...large, approval });
    assert.equal((await call('create_payment', { ...large, approval }))['replayed'], true);
    assert.deepEqual(sent, ['create']);
    assert.equal(log.find(({ event }) => event === 'intent')?.approvedBy, 'amal');
  });
  it('refuses an approval for anything else, from anyone else, or too late', async () => {
    let now = Date.now();
    const { call, sent } = setup({ now: () => now });
    const subject = decodeApprovalRequest(await need(call, large));
    const approval = signApproval(subject, approver.privateKey, now);
    for (const changed of [{ amount: 18001 }, { reference: 'shop-2' }, { currency: 'KWD' }, { returnUrl: 'https://evil.example/' }, { provider: 'mock' }, { idempotencyKey: 'again' }]) await need(call, { ...large, ...changed, approval });
    const stranger = generateKeyPairSync('ed25519').privateKey;
    await need(call, { ...large, approval: signApproval(subject, stranger, now) });
    const [head, signature] = approval.split('.');
    for (const token of ['x', 'a.b', `${head}.`, `.${signature}`, `${Buffer.from('{"expiresAt":9e15}').toString('base64url')}.${signature}`, `${Buffer.from(`{"expiresAt":${now + 30 * 60_000}}`).toString('base64url')}.${signature}`]) await need(call, { ...large, approval: token });
    const later = signApproval(subject, approver.privateKey, now + 3 * 60 * 60 * 1000);
    await need(call, { ...large, approval: later });
    now += 16 * 60 * 1000;
    await need(call, { ...large, approval });
    assert.deepEqual(sent, []);
    // The signature is made with a key type nobody can mistake for another.
    assert.equal(createPrivateKey(approver.privateKey).asymmetricKeyType, 'ed25519');
  });
  it('asks for approval in a currency the policy forgot', async () => {
    const { call } = setup();
    await need(call, { ...order, currency: 'KWD', amount: 1000 });
  });
  it('binds the approval of a full refund to the amount shown', async () => {
    const { call, engine } = setup({ grants: [{ ...agent, approvalAbove: { SAR: 0 } }] });
    const { id } = await engine.call('create_payment', order, OPERATOR) as { id: string };
    const subject = decodeApprovalRequest(await need(call, { paymentId: id }, 'refund_payment'));
    assert.equal(subject.amount, 10000);
    assert.equal((await call('refund_payment', { paymentId: id, approval: signApproval(subject, approver.privateKey) }))['amount'], 10000);
  });
  it('says the same in a simulation, without contacting anyone', async () => {
    const { call, sent } = setup();
    const verdict = async (input: object) => (await call('simulate_payment', { ...order, ...input }))['policy'];
    assert.deepEqual(await verdict({}), { decision: 'allowed' });
    assert.equal((await verdict({ amount: 30000 })).decision, 'denied');
    const { decision, approvalRequest } = await verdict({ amount: 18000 });
    assert.equal(decision, 'approval_required');
    // The connector itself runs, on a transport that goes nowhere: simulating needs no second copy of its rules.
    assert.deepEqual(sent, ['create', 'create', 'create']);
    await call('create_payment', { ...large, approval: signApproval(decodeApprovalRequest(approvalRequest), approver.privateKey) });
    assert.equal((await engineVerdict(call)).decision, 'denied');
    async function engineVerdict(run: typeof call) { return (await run('simulate_payment', order, OBSERVER))['policy']; }
  });
});

describe('engine: one attempt, one payment', () => {
  it('returns the first result for the same request, on any surface', async () => {
    const { call, sent } = setup();
    const first = await call('create_payment', order);
    assert.deepEqual(await call('create_payment', order), { ...first, replayed: true });
    await assert.rejects(call('create_payment', { ...order, amount: 9000 }), code('idempotency_conflict'));
    assert.deepEqual(sent, ['create']);
    await call('create_payment', { ...order, amount: 9000, idempotencyKey: 'second-try' });
    assert.deepEqual(sent, ['create', 'create']);
  });
  it('does not refund twice for the same words', async () => {
    const { call, sent } = setup({ grants: [{ ...agent, approvalAbove: { SAR: 20000 } }] });
    const { id } = await call('create_payment', order) as { id: string };
    await call('refund_payment', { paymentId: id, amount: 100 });
    assert.equal((await call('refund_payment', { paymentId: id, amount: 100 }))['replayed'], true);
    assert.equal(sent.filter((name) => name === 'refund').length, 1);
    await call('refund_payment', { paymentId: id, amount: 100, idempotencyKey: 'another' });
    assert.equal(sent.filter((name) => name === 'refund').length, 2);
  });
  it('does not replay a change to a payment the caller may not see', async () => {
    const { engine, call } = setup({ grants: [{ ...agent, approvalAbove: { SAR: 20000 } }] });
    const { id } = await engine.call('create_payment', { ...order, reference: 'other-1' }, OPERATOR) as { id: string };
    await engine.call('refund_payment', { paymentId: id, amount: 100 }, OPERATOR);
    await assert.rejects(call('refund_payment', { paymentId: id, amount: 100 }), code('permission_denied'));
    assert.equal((await engine.call('refund_payment', { paymentId: id, amount: 100 }, OPERATOR))['replayed'], true);
  });
  it('sends nothing when the audit log cannot be written', async () => {
    let broken = true;
    const { call, sent } = setup({ grants: [{ ...agent, limits: { SAR: { perTransaction: 10000, perDay: 10000, countPerDay: 1 } } }], audit: { append: async () => { if (broken) throw new Error('disk full'); } } });
    await assert.rejects(call('create_payment', order), code('configuration_error'));
    assert.deepEqual(sent, []);
    broken = false;
    await call('create_payment', order);
  });
  it('still returns the answer when only the note about it fails', async (t) => {
    t.mock.method(console, 'error', () => {});
    let entries = 0;
    const { call } = setup({ audit: { append: async () => { entries += 1; if (entries > 1) throw new Error('disk full'); } } });
    assert.equal((await call('create_payment', order))['status'], 'requires_action');
  });
  it('writes who, what and how it ended, and no customer data', async () => {
    const { call, log } = setup();
    await call('create_payment', { ...order, customer: { email: 'noura@example.com' } });
    assert.deepEqual(log.map(({ event }) => event), ['intent', 'result']);
    const { auditId, ...result } = log[1]!;
    assert.equal(auditId, log[0]!.auditId);
    assert.deepEqual({ ...result, paymentId: Boolean(result.paymentId) }, { event: 'result', caller: 'agent', operation: 'create_payment', environment: 'sandbox', provider: 'bank', reference: 'shop-1', paymentId: true, amount: 10000, currency: 'SAR', approvedBy: undefined, status: 'requires_action', outcome: 'answered' });
    assert.ok(!JSON.stringify(log).includes('noura'));
  });
  it('checks who owns the payment before it shows a refund', async () => {
    let parent: string | undefined;
    const { call, engine } = setup({ connector: { retrieveRefund: async (id) => ({ id, status: 'succeeded', paymentId: parent, raw: {} }) } });
    const own = await call('create_payment', order) as { id: string };
    await assert.rejects(call('get_refund', { paymentId: own.id, refundId: 'bank:r' }), code('permission_denied'), 'nobody says whose refund this is');
    parent = own.id.slice('bank:'.length);
    const foreign = await engine.call('create_payment', { ...order, reference: 'other-1' }, OPERATOR) as { id: string };
    assert.equal((await call('get_refund', { paymentId: own.id, refundId: 'bank:r' }))['status'], 'succeeded');
    await assert.rejects(call('get_refund', { paymentId: foreign.id, refundId: 'bank:r' }), code('permission_denied'));
  });
  it('does not call a payment matched when the provider is unsure', async () => {
    const { call } = setup({ connector: { retrieve: async (id) => ({ id, status: 'unknown', amount: 10000, currency: 'SAR', reference: 'shop-1', raw: {} }) } });
    assert.equal((await call('reconcile_payments', { payments: [{ paymentId: 'bank:x', amount: 10000, currency: 'SAR' }] }))['unresolved'], 1);
  });
  it('compares records with the provider', async () => {
    const { call } = setup();
    const { id } = await call('create_payment', order) as { id: string };
    const answer = await call('reconcile_payments', { payments: [{ paymentId: id, amount: 10000, currency: 'SAR', status: 'succeeded' }, { paymentId: id, amount: 9000, currency: 'SAR' }, { paymentId: 'bank:broken', amount: 1, currency: 'SAR' }] }).catch((error) => error);
    if (answer instanceof Error) throw answer;
    assert.deepEqual([answer['matched'], answer['mismatched'], answer['unresolved']], [1, 1, 1]);
    assert.deepEqual(answer['results'][1].differences, [{ field: 'amount', recorded: 9000, provider: 10000 }]);
  });
});

describe('policy', () => {
  const parse = (grant: object, more: object = {}) => () => parsePolicy({ grants: [{ id: 'a', allow: ['discover'], ...grant }], ...more });
  it('refuses policies that would allow more than they seem to', () => {
    for (const bad of [parse({ allow: ['execute'] }), parse({ allow: ['*'] }), parse({ allow: ['create_payment'] }), parse({ allow: ['create_payment'], limits: {} }), parse({ approvalAbove: { SAR: 1 } }), parse({ id: 'operator' }), parse({ limit: {} }), parse({ expiresAt: '2026-99-99T' }), parse({}, { approvers: [{ name: 'x', publicKey: 'bm90IGEga2V5' }] }), () => parsePolicy(null), () => parsePolicy({ grants: [{ id: 'a', allow: [] }, { id: 'a', allow: [] }] })]) assert.throws(bad, code('configuration_error'));
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
    assert.throws(parse({}, { approvers: [{ name: 'x', publicKey: rsa }] }), code('configuration_error'));
    assert.throws(parse({ allow: ['void_payment'] }), code('configuration_error'));
  });
  it('knows a caller by its key and stores only the hash', () => {
    const { key, keyHash } = createGrantKey();
    const { engine } = setup({ grants: [{ ...agent, keyHash }] });
    assert.equal(engine.authenticate(key)?.id, 'agent');
    for (const wrong of ['', keyHash, `${key}x`]) assert.equal(engine.authenticate(wrong), undefined);
    assert.equal(setup().engine.authenticate(''), undefined);
    assert.throws(() => new Engine({ payments: new Payments({ provider: 'mock' }), policy: { grants: [] } }), code('configuration_error'));
  });
});

describe('FileState', () => {
  it('remembers attempts, limits and the audit log across restarts', async () => {
    const path = directory();
    const first = setup({ state: new FileState(path), audit: new FileState(path) });
    await first.call('create_payment', order);
    const second = setup({ state: new FileState(path), audit: new FileState(path) });
    assert.equal((await second.call('create_payment', order))['replayed'], true);
    assert.deepEqual(second.sent, []);
    const { entries, unfinished, brokenAt } = new FileState(path).verifyAudit();
    assert.deepEqual([entries, unfinished, brokenAt], [3, [], undefined]);
  });
  it('lets one of many claim a key, and counts every update', async () => {
    const path = directory();
    const stores = Array.from({ length: 5 }, () => new FileState(path));
    const record = { state: 'in_progress', fingerprint: 'f' } as const;
    assert.equal((await Promise.all(stores.map((store) => store.claim('k', record, 1000)))).filter((existing) => existing === undefined).length, 1);
    await Promise.all(stores.flatMap((store) => [1, 2, 3].map(() => store.update('n', 1000, (current) => ((current as number | undefined) ?? 0) + 1))));
    let total: unknown;
    await stores[0]!.update('n', 1000, (current) => (total = current));
    assert.equal(total, 15);
  });
  it('forgets expired records and fails loudly on damaged ones', async () => {
    const path = directory();
    const store = new FileState(path);
    const record = { state: 'completed', fingerprint: 'f' } as const;
    await store.claim('k', record, -1);
    assert.equal(await store.claim('k', record, 60_000), undefined);
    assert.deepEqual(await store.claim('k', { state: 'in_progress', fingerprint: 'other' }, 60_000), record);
    assert.deepEqual(await store.claim('k', record, 60_000), record);
    const { readdirSync } = await import('node:fs');
    for (const name of readdirSync(join(path, 'records'))) writeFileSync(join(path, 'records', name), '{');
    await assert.rejects(store.claim('k', record, 60_000), code('configuration_error'));
    await store.delete('k');
    assert.equal(await store.claim('k', record, 60_000), undefined);
  });
  it('clears expired records a few at a time', async () => {
    const path = directory();
    const { readdirSync } = await import('node:fs');
    const old = new FileState(path);
    for (let n = 0; n < 12; n += 1) await old.put(`old-${n}`, { state: 'completed', fingerprint: 'f' }, -1);
    const store = new FileState(path);
    const counts = [];
    for (let n = 0; n < 4; n += 1) { await store.claim(`new-${n}`, { state: 'completed', fingerprint: 'f' }, 60_000); counts.push(readdirSync(join(path, 'records')).length); }
    assert.deepEqual(counts, [8, 4, 3, 4]);
  });
  it('notices a changed, missing or added audit entry, and an execution without a result', async () => {
    const path = directory();
    const store = new FileState(path);
    const entry = { auditId: 'a', caller: 'x', operation: 'create_payment', environment: 'sandbox', amount: 100 } as const;
    for (const event of ['intent', 'result', 'intent'] as const) await store.append({ ...entry, event, auditId: event === 'result' ? 'a' : `${event}` === 'intent' ? 'a' : 'b' });
    assert.deepEqual(store.verifyAudit().unfinished, ['a']);
    const file = join(path, 'audit.jsonl');
    const lines = readFileSync(file, 'utf8').trimEnd().split('\n');
    const check = (changed: string[]) => { writeFileSync(file, `${changed.join('\n')}\n`); return store.verifyAudit().brokenAt; };
    assert.equal(check([lines[0]!, lines[1]!.replace('100', '1'), lines[2]!]), 2);
    assert.equal(check([lines[0]!, lines[2]!]), 2);
    assert.equal(check([lines[0]!, 'not json', lines[2]!]), 2);
    // Changed together with its own hash: the next entry gives it away.
    const { hash: _, ...body } = JSON.parse(lines[1]!);
    const forged = { ...body, amount: 1 };
    assert.equal(check([lines[0]!, JSON.stringify({ ...forged, hash: sha256Hex(canonicalJson(forged)) }), lines[2]!]), 3);
    assert.equal(check(lines), undefined);
  });
  it('waits for a lock and never breaks one', async () => {
    const path = directory();
    const store = new FileState(path);
    writeFileSync(join(path, 'lock'), '999999');
    const claim = store.claim('k', { state: 'in_progress', fingerprint: 'f' }, 1000);
    setTimeout(() => rmSync(join(path, 'lock')), 40);
    assert.equal(await claim, undefined);
  });
});
