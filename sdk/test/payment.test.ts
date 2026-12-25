import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { payment, Payments, PaymentError } from '../src/index.ts';
import { decodeApprovalRequest, signApproval } from '../src/policy.ts';
import { fakeFetch } from '../src/testing/index.ts';
import { moyasarFixture, tapFixture } from './fixtures.ts';

const saved = { ...process.env };
function environment(values: Record<string, string>): void {
  for (const name of Object.keys(process.env)) if (/^(PAYMENT|MOYASAR|TAP|NOON)_/.test(name)) delete process.env[name];
  Object.assign(process.env, values);
}
afterEach(() => { environment({}); Object.assign(process.env, saved); });
const order = { amount: 15000, currency: 'SAR', reference: 'order_123' };
const code = (expected: string) => (error: unknown) => { assert.equal((error as PaymentError).code, expected, String(error)); return true; };

describe('providers from the environment', () => {
  const ids = (values: Record<string, string>) => { environment(values); return new Payments().providers; };
  it('uses every provider whose credentials are complete, named ones first', () => {
    assert.deepEqual(ids({ TAP_SECRET_KEY: 'sk_test_1', NOON_API_KEY: 'half' }), ['tap']);
    assert.deepEqual(ids({ TAP_SECRET_KEY: 'sk_test_1', MOYASAR_SECRET_KEY: 'sk_test_1' }), ['moyasar', 'tap']);
    assert.deepEqual(ids({ TAP_SECRET_KEY: 'sk_test_1', MOYASAR_SECRET_KEY: 'sk_test_1', PAYMENT_PROVIDER: 'tap' }), ['tap', 'moyasar']);
    assert.throws(() => ids({}), code('configuration_error'));
  });
  it('sends new payments only to the named ones, and gives the generic key only to that one', async () => {
    environment({ MOYASAR_SECRET_KEY: 'sk_test_moyasar', PAYMENT_PROVIDER: 'tap', PAYMENT_API_KEY: 'sk_test_generic' });
    const fetch = fakeFetch(...tapFixture.created);
    const client = new Payments({ fetch });
    assert.equal((await client.create({ ...tapFixture.request })).provider, 'tap');
    assert.equal(fetch.calls[0]!.headers['authorization'], 'Bearer sk_test_generic');
    const { candidates } = await client.route(tapFixture.request);
    assert.deepEqual(candidates, ['tap']);
    environment({ PAYMENT_PROVIDER: 'tap, moyasar', TAP_SECRET_KEY: 'sk_test_1', MOYASAR_SECRET_KEY: 'sk_test_1' });
    assert.deepEqual((await new Payments().route(tapFixture.request)).candidates, ['tap', 'moyasar']);
  });
  it('takes the environment and return address from variables', async () => {
    environment({ PAYMENT_PROVIDER: 'moyasar', MOYASAR_SECRET_KEY: 'sk_live_1', PAYMENT_ENVIRONMENT: 'production', PAYMENT_RETURN_URL: 'https://shop.example/back' });
    const client = new Payments();
    assert.equal(client.environment, 'production');
    assert.match(JSON.stringify((await client.simulate(order)).wouldSend), /shop\.example\/back/);
  });
});

describe('payment()', () => {
  it('is the whole of a first payment, and the provider can be named in the call', async () => {
    environment({ PAYMENT_PROVIDER: 'moyasar', MOYASAR_SECRET_KEY: 'sk_test_1' });
    const fetch = fakeFetch(...moyasarFixture.created);
    payment.configure({ fetch });
    assert.equal((await payment(order)).provider, 'moyasar');
    const mock = await payment({ ...order, provider: 'mock' });
    assert.equal((await payment.retrieve(mock.id)).status, 'succeeded');
    assert.equal((await payment.refund({ paymentId: mock.id, amount: 100 })).amount, 100);
    const held = await payment({ ...order, provider: 'mock', capture: false });
    assert.equal((await payment.capture(held.id, { amount: 100 })).amount, 100);
    assert.equal((await payment.void(held.id)).status, 'voided');
    await assert.rejects(payment({ ...order, provider: 'tap' }), (error: PaymentError) => code('configuration_error')(error) && /TAP_SECRET_KEY/.test(error.message));
    assert.equal(fetch.calls.length, 1);
  });
  it('simulates with the real connector and sends nothing', async () => {
    const fetch = fakeFetch();
    payment.configure({ providers: { tap: { credentials: { secretKey: 'sk_test_do_not_show' } }, moyasar: { credentials: { secretKey: 'sk_test_do_not_show_2' } } }, fetch, routing: { providers: ['tap', 'moyasar'], fees: { tap: { percent: 1.75, fixed: 100 } } } });
    const simulation = await payment.simulate(tapFixture.request);
    assert.deepEqual([simulation.accepted, simulation.provider, simulation.route.candidates], [true, 'tap', ['tap', 'moyasar']]);
    assert.deepEqual(simulation.fees, [{ provider: 'tap', amount: 363, currency: 'SAR' }]);
    assert.equal(simulation.wouldSend!.url, 'https://api.tap.company/v2/charges');
    assert.ok(!JSON.stringify(simulation).includes('do_not_show'));
    assert.equal(fetch.calls.length, 0);
    const refused = await payment.simulate({ ...order, currency: 'JPY' });
    assert.deepEqual([refused.accepted, refused.problem!['code'], refused.route.excluded.length], [false, 'no_route', 2]);
  });
});

describe('command line', () => {
  const directory = mkdtempSync(join(tmpdir(), 'fr-cli-'));
  const env = { PATH: saved['PATH'], PAYMENT_PROVIDER: 'mock', BRIDRAIL_STATE: join(directory, 'state') } as NodeJS.ProcessEnv;
  const run = (...args: string[]) => spawnSync(process.execPath, ['src/cli.ts', ...args], { encoding: 'utf8', env });
  process.on('exit', () => rmSync(directory, { recursive: true, force: true }));

  it('runs operations with flags the contract gives types to', () => {
    const { stdout, status } = run('create-payment', '--amount', '15000', '--currency=SAR', '--reference', 'cli-1', '--capture', 'false', '--customer.first-name', 'Noura');
    assert.equal(status, 0);
    const { id } = JSON.parse(stdout);
    assert.equal(JSON.parse(run('get-payment', '--payment-id', id).stdout).status, 'authorized');
    const wrong = run('create-payment', '--amount', 'many', '--currency', 'SAR', '--reference', 'x');
    assert.deepEqual([wrong.status, JSON.parse(wrong.stderr).error.code], [1, 'invalid_request']);
    const lost = run('create-payment', '--amount', '15092', '--currency', 'SAR', '--reference', 'cli-2');
    assert.deepEqual([lost.status, JSON.parse(lost.stderr).error.outcome], [3, 'unknown']);
    assert.match(run('audit').stdout, /unbroken/);
    assert.match(run('help', 'refund-payment').stdout, /--payment-id \(required\)/);
    assert.equal(run('launder').status, 1);
  });
  it('takes a grant through limit, approval and execution', () => {
    const privateKey = join(directory, 'approver.pem');
    const publicKey = /"publicKey": "([^"]+)"/.exec(run('approval-key', privateKey).stdout)![1];
    assert.notEqual(run('approval-key', privateKey).status, 0, 'never overwrites a key');
    const policy = join(directory, 'policy.json');
    writeFileSync(policy, JSON.stringify({ grants: [{ id: 'bot', allow: ['create_payment'], limits: { SAR: { perTransaction: 90000, perDay: 90000, countPerDay: 9 } }, approvalAbove: { SAR: 1000 } }], approvers: [{ name: 'amal', publicKey }] }));
    const pay = (...more: string[]) => run('create-payment', '--policy', policy, '--grant', 'bot', '--amount', '15000', '--currency', 'SAR', '--reference', 'cli-3', ...more);
    const { error } = JSON.parse(pay().stderr);
    assert.equal(error.code, 'approval_required');
    const unattended = run('approve', error.approvalRequest, '--key', privateKey);
    assert.deepEqual([unattended.status, /at a terminal/.test(unattended.stderr)], [1, true]);
    const token = signApproval(decodeApprovalRequest(error.approvalRequest), readFileSync(privateKey, 'utf8'));
    assert.equal(JSON.parse(pay('--approval', token).stdout).status, 'requires_action');
    assert.match(readFileSync(join(directory, 'state', 'audit.jsonl'), 'utf8'), /"approvedBy":"amal"/);
  });
  it('makes a gateway key whose hash is what the policy needs', () => {
    const [, key, hash] = /shown once: (\S+)\n.*: ([0-9a-f]{64})/.exec(run('grant-key').stdout)!;
    assert.equal(execFileSync('sha256sum', { input: key, encoding: 'utf8' }).slice(0, 64), hash);
  });
});
