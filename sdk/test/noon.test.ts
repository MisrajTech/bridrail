import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Payments, PaymentError, type CreatePaymentRequest } from '../src/index.ts';
import { fakeFetch, type FakeReply } from '../src/testing/index.ts';
import fixture from './fixtures/noon.ts';

const client = (replies: FakeReply[], more: Record<string, string> = {}, environment: 'sandbox' | 'production' = 'sandbox') => {
  const fetch = fakeFetch(...replies);
  return { fetch, payments: new Payments({ provider: 'noon', credentials: { ...fixture.credentials, ...more }, environment, fetch, sleep: async () => {} }) };
};
const reply = (order: object, more: object = {}): FakeReply => ({ json: { resultCode: 0, result: { order: { id: 142850812345, amount: 150, currency: 'SAR', reference: 'order-123', ...order }, ...more } } });
const code = (expected: string) => (error: unknown) => { assert.equal((error as PaymentError).code, expected, String(error)); return true; };
const id = 'noon:142850812345';

describe('noon', () => {
  it('asks for a hosted page at the host of the account, with noon\'s own header', async () => {
    const { fetch, payments } = client(fixture.created);
    await payments.create({ ...fixture.request, capture: false } as CreatePaymentRequest);
    const [call] = fetch.calls;
    assert.equal(call!.url, 'https://api-test.sa.noonpayments.com/payment/v1/order');
    assert.equal(call!.headers['authorization'], `Key ${Buffer.from('my_shop.checkout:noon-key-0123456789abcdef').toString('base64')}`);
    assert.deepEqual(call!.json, {
      apiOperation: 'INITIATE', order: { amount: '150.00', currency: 'SAR', reference: 'order-123', category: 'pay', channel: 'web', name: 'Order 123' },
      configuration: { returnUrl: 'https://shop.example/return', paymentAction: 'AUTHORIZE' }, billing: { address: { street: 'King Fahd Road', city: 'Riyadh', country: 'SA' } },
    });
    for (const [region, host] of [['AE', 'api'], ['EG', 'api.eg']]) {
      const live = client(fixture.created, { region: region! }, 'production');
      await live.payments.create(fixture.request);
      assert.equal(new URL(live.fetch.calls[0]!.url).host, `${host}.noonpayments.com`);
    }
  });
  it('reports what was captured, and nothing when noon does not say', async () => {
    assert.equal((await client([reply({ status: 'PARTIALLY_CAPTURED', totalCapturedAmount: 100 })]).payments.retrieve(id)).amount, 10000);
    assert.equal((await client([reply({ status: 'PARTIALLY_CAPTURED' })]).payments.retrieve(id)).amount, undefined);
    assert.equal((await client([reply({ status: 'PARTIALLY_REVERSED' })]).payments.retrieve(id)).status, 'unknown');
  });
  it('captures part of what was reserved', async () => {
    const { fetch, payments } = client([reply({ status: 'AUTHORIZED' }), reply({ status: 'PARTIALLY_CAPTURED', totalCapturedAmount: 40 })]);
    assert.equal((await payments.capture(id, { amount: 4000, idempotencyKey: 'c1' })).amount, 4000);
    assert.deepEqual(fetch.calls[1]!.json, { apiOperation: 'CAPTURE', order: { id: '142850812345' }, transaction: { amount: '40.00', currency: 'SAR', transactionReference: 'c1' } });
  });
  it('does not call a reversal done when the order is still authorized', async () => {
    await assert.rejects(client([reply({ status: 'AUTHORIZED' }), reply({ status: 'AUTHORIZED' })]).payments.void(id), code('invalid_request'));
    assert.equal((await client([reply({ status: 'AUTHORIZED' }), reply({ status: 'REVERSED' })]).payments.void(id)).status, 'voided');
  });
  it('finds a refund again through its order', async () => {
    const paid = reply({ status: 'CAPTURED', totalCapturedAmount: 150 });
    const { payments } = client([paid, reply({}, { transaction: { id: 'T-2.b', status: 'PENDING' } }), reply({ status: 'PARTIALLY_REFUNDED' }, { transactions: [{ id: 'T-2.b', type: 'REFUND', status: 'SUCCESS', amount: 50 }] }), paid]);
    const refund = await payments.refund({ paymentId: id, amount: 5000 });
    assert.equal(refund.status, 'pending');
    const later = await payments.retrieveRefund(refund);
    assert.deepEqual([later.status, later.amount], ['succeeded', 5000]);
    await assert.rejects(payments.retrieveRefund(refund), code('not_found'));
    await assert.rejects(client([paid, reply({}, { transaction: {} })]).payments.refund({ paymentId: id }), code('ambiguous_outcome'));
  });
  it('tells a missing order from a refusal', async () => {
    const missing = { status: 400, json: { resultCode: 19001, message: 'Order not found' } };
    assert.equal(await client([missing]).payments.findByReference({ provider: 'noon', reference: 'r' }), undefined);
    await assert.rejects(client([missing]).payments.retrieve(id), code('not_found'));
    await assert.rejects(client([{ json: { resultCode: 5001, message: 'Bad category' } }]).payments.create(fixture.request), (error: PaymentError) => code('invalid_request')(error) && error.providerCode === '5001');
  });
  it('settles a lost answer by reference, without sending it again', async () => {
    const { fetch, payments } = client([{ error: 'reset' }, reply({ status: 'CAPTURED', totalCapturedAmount: 150 })]);
    assert.equal((await payments.create(fixture.request)).status, 'succeeded');
    assert.deepEqual(fetch.calls.map(({ url }) => new URL(url).pathname), ['/payment/v1/order', '/payment/v1/order/getbyreference/order-123']);
  });
});
