import assert from 'node:assert/strict';
import { createCipheriv, createHash, createHmac } from 'node:crypto';
import { describe, it } from 'node:test';
import { Payments, type WebhookInput } from '../src/index.ts';
import { fakeFetch, type ConformanceFixture, type FakeReply } from '../src/testing/index.ts';
import * as fx from './fixtures.ts';

const verify = (fixture: ConformanceFixture, input: WebhookInput, ...replies: FakeReply[]) => new Payments({ provider: fixture.connector.id, credentials: fixture.credentials, fetch: fakeFetch(...replies) }).webhooks.verify(input);
const hmac = (algorithm: string, key: string, text: string, encoding: 'hex' | 'base64' = 'hex') => createHmac(algorithm, key).update(text).digest(encoding);

describe('refund webhooks', () => {
  it('PayTabs', async () => {
    for (const [status, type] of [['A', 'refund.succeeded'], ['P', 'refund.pending'], ['D', 'refund.failed'], ['?', 'refund.unknown']]) {
      const body = JSON.stringify({ tran_ref: 'T2', previous_tran_ref: 'T1', tran_type: 'Refund', cart_id: 'order-123', cart_currency: 'SAR', cart_amount: '50.00', payment_result: { response_status: status } });
      const event = await verify(fx.paytabsFixture, { body, headers: { signature: hmac('sha256', 'SKEYpaytabs0123456789', body) } });
      assert.deepEqual([event.type, event.refund?.id, event.refund?.paymentId, event.refund?.amount], [type, 'paytabs:T2', 'paytabs:T1', 5000]);
      assert.equal(event.payment, undefined);
    }
  });
  it('HyperPay', async () => {
    const send = (payload: object, type = 'PAYMENT') => {
      const iv = Buffer.alloc(12, 3);
      const cipher = createCipheriv('aes-256-gcm', Buffer.alloc(32, 0xaa), iv);
      const encryptedBody = Buffer.concat([cipher.update(JSON.stringify({ type, payload })), cipher.final()]).toString('hex');
      // Some accounts receive the cipher text wrapped in JSON.
      return verify(fx.hyperpayFixture, { body: JSON.stringify({ encryptedBody }), headers: { 'x-initialization-vector': iv.toString('hex'), 'x-authentication-tag': cipher.getAuthTag().toString('hex') } });
    };
    const refund = (code: string) => send({ id: 'R1', referencedId: 'P1', paymentType: 'RF', paymentBrand: 'MADA', amount: '50.00', currency: 'SAR', result: { code } });
    const event = await refund('000.100.110');
    assert.deepEqual([event.type, event.refund?.id, event.refund?.paymentId, event.refund?.amount], ['refund.succeeded', 'hyperpay:mada.pay_R1', 'hyperpay:mada.pay_P1', 5000]);
    assert.equal((await refund('800.100.155')).type, 'refund.failed');
    assert.equal((await refund('900.100.300')).type, 'refund.unknown');
    assert.equal((await send({ id: 'x' }, 'REGISTRATION')).type, 'other');
  });
  it('MyFatoorah', async () => {
    const send = (Status: string) => verify(fx.myfatoorahFixture, {
      body: JSON.stringify({ Event: { Reference: 'WH-1', Name: 'REFUND_STATUS_CHANGED' }, Data: { Refund: { Id: 111147, Status }, Amount: { ValueInBaseCurrency: 3.5, BaseCurrency: 'KWD' }, ReferencedInvoice: { Id: 5620277 } } }),
      headers: { 'myfatoorah-signature': hmac('sha256', 'mf-webhook-secret', `Refund.Id=111147,Refund.Status=${Status},Amount.ValueInBaseCurrency=3.5,ReferencedInvoice.Id=5620277`, 'base64') },
    });
    const event = await send('REFUNDED');
    assert.deepEqual([event.type, event.refund?.id, event.refund?.paymentId, event.refund?.amount], ['refund.succeeded', 'myfatoorah:5620277.111147', 'myfatoorah:5620277', 3500]);
    assert.equal((await send('CANCELED')).type, 'refund.failed');
  });
  it('Paymob, and a void', async () => {
    const send = (flags: object) => {
      const obj = { id: 9, amount_cents: 5000, created_at: 't', currency: 'EGP', error_occured: false, has_parent_transaction: true, parent_transaction: 7, integration_id: 1, is_3d_secure: false, is_auth: false, is_capture: false, is_refunded: false, is_standalone_payment: true, is_voided: false, order: { id: 1, merchant_order_id: 'order-123' }, owner: 1, pending: false, source_data: { pan: '1', sub_type: 'V', type: 'card' }, success: true, ...flags };
      const signed = `5000tEGPfalsetrue91falsefalsefalsefalsetruefalse11${obj.pending}1Vcard${obj.success}`;
      // What the webhook says about the parent is not signed, so Paymob's own answer has to win.
      return verify(fx.paymobFixture, { body: JSON.stringify({ type: 'TRANSACTION', obj: { ...obj, parent_transaction: 666 } }), headers: {}, url: `https://shop.example/hook?hmac=${hmac('sha512', 'PAYMOBHMACSECRET', signed)}` }, { json: obj });
    };
    const event = await send({ is_refund: true });
    assert.deepEqual([event.type, event.refund?.id, event.refund?.paymentId, event.refund?.amount], ['refund.succeeded', 'paymob:txn_9', 'paymob:txn_7', 5000]);
    assert.equal((await send({ is_refund: true, success: false })).type, 'refund.failed');
    assert.equal((await send({ is_refund: true, success: false, pending: true })).type, 'refund.pending');
    assert.equal((await send({ is_void: true })).type, 'payment.voided');
  });
  it('Checkout.com', async () => {
    const send = (type: string) => {
      const body = JSON.stringify({ id: 'evt_1', type, data: { id: 'pay_1', action_id: 'act_1', amount: 5000, currency: 'AED', reference: 'order-123' } });
      return verify(fx.checkoutFixture, { body, headers: { 'cko-signature': hmac('sha256', 'cko-webhook-secret', body) } });
    };
    const event = await send('payment_refunded');
    assert.deepEqual([event.type, event.refund?.id, event.refund?.paymentId, event.refund?.amount], ['refund.succeeded', 'checkout:pay_1.act_1', 'checkout:pay_1', 5000]);
    assert.equal((await send('payment_refund_declined')).type, 'refund.failed');
    assert.equal((await send('payment_approved')).type, 'payment.authorized');
    assert.equal((await send('dispute_received')).type, 'other');
  });
  it('Amazon Payment Services', async () => {
    const send = (status: string, command = 'REFUND') => {
      const fields: Record<string, string> = { amount: '5000', command, currency: 'SAR', fort_id: '99', maintenance_reference: 'r-1', merchant_reference: 'order-123-1a2b3c4d', status };
      const signature = createHash('sha256').update(`aps-response-phrase${Object.entries(fields).map(([k, v]) => `${k}=${v}`).join('')}aps-response-phrase`).digest('hex');
      return verify(fx.apsFixture, { body: JSON.stringify({ ...fields, signature }), headers: {} });
    };
    const event = await send('06');
    assert.deepEqual([event.type, event.refund?.id, event.refund?.paymentId, event.refund?.amount], ['refund.succeeded', 'aps:r-1', 'aps:SAR.order-123-1a2b3c4d', 5000]);
    assert.equal((await send('07')).type, 'refund.failed');
    assert.equal((await send('04', 'CAPTURE')).type, 'other');
  });
});

describe('PayTabs saved cards', () => {
  it('keeps the token of a paid payment and charges it as a recurring transaction', async () => {
    const paid = { ...(fx.paytabsFixture.retrieved.succeeded[0]!.json as object), token: '2C4652BF67A3EA33C6B590FE658078BD' };
    const fetch = fakeFetch({ json: paid }, { json: { ...paid, tran_ref: 'T5', cart_id: 'renewal-1' } }, { error: 'timeout' });
    const payments = new Payments({ provider: 'paytabs', credentials: fx.paytabsFixture.credentials, fetch, sleep: async () => {} });
    const { savedCard } = await payments.retrieve('paytabs:TST2600100001');
    assert.deepEqual(savedCard, { token: 'paytabs:2C4652BF67A3EA33C6B590FE658078BD', brand: 'VISA', last4: '1111' });
    const charge = { token: savedCard!.token, amount: 15000, currency: 'SAR', reference: 'renewal-1' };
    assert.equal((await payments.chargeSavedCard(charge)).id, 'paytabs:T5');
    assert.deepEqual([fetch.calls[1]!.json.tran_class, fetch.calls[1]!.json.token], ['recurring', '2C4652BF67A3EA33C6B590FE658078BD']);
    await assert.rejects(payments.chargeSavedCard(charge), { code: 'ambiguous_outcome' });
    assert.equal(fetch.calls.length, 3, 'a charge that may have happened is not repeated');
  });
});
