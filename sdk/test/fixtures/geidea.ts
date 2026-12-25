// Geidea answers in the shape of its documentation and of @rawasi/payments' client. Ids and keys are made up.
import { createHmac } from 'node:crypto';
import geidea from '../../src/connectors/geidea.ts';
import type { ConformanceFixture } from '../../src/testing/index.ts';

const credentials = { publicKey: '3448c010-87b1-41e7-9771-cac444268cfb', apiPassword: 'geidea-api-password-0123456789', region: 'SA' };
export const order = (status: string, detailedStatus: string, extra = {}) => ({ responseCode: '000', responseMessage: 'Success', order: { orderId: 'f1a2b3c4-1111-4222-8333-444455556666', amount: 150, totalAmount: 150, currency: 'SAR', status, detailedStatus, merchantReferenceId: 'order-123-1a2b3c4d', totalRefundedAmount: 0, ...extra } });
const paid = order('Success', 'Paid');

const fixture: ConformanceFixture = {
  connector: geidea, credentials,
  request: { amount: 15000, currency: 'SAR', reference: 'order-123', returnUrl: 'https://shop.example/return', webhookUrl: 'https://shop.example/webhooks/geidea' },
  created: [{ json: { responseCode: '000', responseMessage: 'Success', session: { id: '5e1f0c2a-session', status: 'Initiated', amount: 150, currency: 'SAR' } } }],
  retrieved: {
    succeeded: [{ json: paid }], failed: [{ json: order('Failed', 'AuthenticationFailed') }], requires_action: [{ status: 404, json: { responseCode: '100', responseMessage: 'Not found' } }], authorized: [{ json: order('Success', 'Authorised') }],
    voided: [{ json: order('Success', 'Cancelled') }], partially_refunded: [{ json: order('Success', 'PartiallyRefunded', { totalRefundedAmount: 50 }) }], refunded: [{ json: order('Success', 'Refunded', { totalRefundedAmount: 150 }) }], unknown: [{ json: order('Success', 'SomethingNew') }],
  },
  refunded: [{ json: { ...order('Success', 'Refunded', { totalRefundedAmount: 150 }), detailedResponseCode: '000' } }],
  webhook: {
    genuine: ({ apiPassword, publicKey }) => {
      const timeStamp = '12/23/2026 9:00:00 AM';
      const signature = createHmac('sha256', apiPassword!).update(`${publicKey}150.00SAR${paid.order.orderId}Successorder-123-1a2b3c4d${timeStamp}`).digest('base64');
      return { body: JSON.stringify({ order: paid.order, timeStamp, signature }), headers: {} };
    },
    replies: [{ json: paid }], type: 'payment.succeeded', secret: 'apiPassword', proofOutsideHeaders: true,
    tampered: (body) => [body.replace('"amount":150', '"amount":15'), body.replace('order-123-1a2b3c4d', 'order-124-1a2b3c4d'), body.replace('"Success"', '"Failed"')],
  },
};
export default fixture;
