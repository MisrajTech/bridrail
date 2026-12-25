// noon answers in the shape of its documentation and of Juspay's connector. Ids and keys are made up.
import { createHmac } from 'node:crypto';
import noon from '../../src/connectors/noon.ts';
import type { ConformanceFixture } from '../../src/testing/index.ts';

const order = (status: string, extra = {}, more = {}) => ({
  resultCode: 0, message: 'Processed successfully', resultClass: 0, classDescription: '',
  result: { nextActions: '', order: { status, id: 142850812345, errorCode: status === 'FAILED' ? 19089 : 0, errorMessage: status === 'FAILED' ? 'Insufficient funds' : '', amount: 150, currency: 'SAR', name: 'Order 123', reference: 'order-123', category: 'pay', ...extra }, ...more },
});

const fixture: ConformanceFixture = {
  connector: noon,
  credentials: { apiKey: 'noon-key-0123456789abcdef', businessId: 'my_shop', applicationId: 'checkout', region: 'SA', webhookSecret: 'noon-webhook-secret' },
  request: {
    amount: 15000, currency: 'SAR', reference: 'order-123', description: 'Order  123 ', returnUrl: 'https://shop.example/return',
    billing: { line1: 'King Fahd Road', city: 'Riyadh', country: 'SA' },
  },
  created: [{ json: order('INITIATED', {}, { checkoutData: { postUrl: 'https://pay-test.sa.noonpayments.com/en/default/index?info=abc', jsUrl: 'https://pay-test.sa.noonpayments.com/en/scripts/checkout?url=abc' } }) }],
  retrieved: {
    succeeded: [{ json: order('CAPTURED', { totalCapturedAmount: 150 }) }], requires_action: [{ json: order('INITIATED') }], authorized: [{ json: order('AUTHORIZED', { totalCapturedAmount: 0 }) }],
    processing: [{ json: order('MARKED_FOR_REVIEW') }], failed: [{ json: order('FAILED') }], canceled: [{ json: order('CANCELLED') }], expired: [{ json: order('EXPIRED') }], voided: [{ json: order('REVERSED') }],
    partially_refunded: [{ json: order('PARTIALLY_REFUNDED', { totalCapturedAmount: 150 }, { transactions: [{ id: 'T1', type: 'SALE', status: 'SUCCESS', amount: 150 }, { id: 'T2', type: 'REFUND', status: 'SUCCESS', amount: 50 }, { id: 'T3', type: 'REFUND', status: 'FAILED', amount: 20 }] }) }],
    refunded: [{ json: order('REFUNDED', { totalCapturedAmount: 150 }) }], unknown: [{ json: order('LOCKED') }],
  },
  refunded: [{ json: order('REFUNDED', { totalCapturedAmount: 150 }, { transaction: { id: 'T2', type: 'REFUND', status: 'SUCCESS', amount: 150, currency: 'SAR' } }) }],
  webhook: {
    genuine: ({ webhookSecret }) => ({
      body: JSON.stringify({ orderId: 142850812345, orderStatus: 'CAPTURED', eventId: 'evt-9', eventType: 'Sale', timeStamp: '2026-12-01T10:00:00Z', merchantOrderRef: 'order-123', signature: createHmac('sha512', webhookSecret!).update('142850812345,CAPTURED,evt-9,Sale,2026-12-01T10:00:00Z').digest('base64') }),
      headers: {},
    }),
    replies: [{ json: order('CAPTURED', { totalCapturedAmount: 150 }) }], type: 'payment.succeeded', secret: 'webhookSecret', proofOutsideHeaders: true,
    tampered: (body) => [body.replace('142850812345', '142850812346'), body.replace('"CAPTURED"', '"FAILED"'), body.replace('evt-9', 'evt-8')],
  },
};

export default fixture;
