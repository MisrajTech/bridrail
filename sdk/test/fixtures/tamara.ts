// Tamara answers in the shape of its API reference. Ids and tokens are made up.
import { createHmac } from 'node:crypto';
import tamara from '../../src/connectors/tamara.ts';
import type { ConformanceFixture } from '../../src/testing/index.ts';
import { instalmentOrder } from './shared/instalments.ts';

const id = '1a2b3c4d-1111-4222-8333-444455556666';
const money = (amount: number) => ({ amount, currency: 'SAR' });
export const order = (status: string, captured = 0, refunded = 0) => ({ order_id: id, order_reference_id: 'order-123', status, total_amount: money(150), captured_amount: money(captured), refunded_amount: money(refunded), canceled_amount: money(0) });
/** Made with the documented algorithm, not with the connector's code. */
export const token = (secret: string, claims: object = {}, head: object = { alg: 'HS256', typ: 'JWT' }) => {
  const text = [head, claims].map((part) => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.');
  return `${text}.${createHmac('sha256', secret).update(text).digest('base64url')}`;
};

const fixture: ConformanceFixture = {
  connector: tamara,
  credentials: { apiToken: 'tamara-api-token-0123456789', notificationToken: 'tamara-notification-token' },
  request: instalmentOrder,
  created: [{ json: { order_id: id, checkout_id: 'chk-1', status: 'new', checkout_url: 'https://checkout-sandbox.tamara.co/checkout/chk-1' } }],
  retrieved: {
    succeeded: [{ json: order('fully_captured', 150) }], requires_action: [{ json: order('new') }], authorized: [{ json: order('authorised') }], voided: [{ json: order('canceled') }], failed: [{ json: order('declined') }], expired: [{ json: order('expired') }],
    partially_refunded: [{ json: order('partially_refunded', 150, 50) }], refunded: [{ json: order('fully_refunded', 150, 150) }], unknown: [{ json: order('updated') }],
  },
  refunded: [{ json: { order_id: id, refund_id: 'ref-1', status: 'fully_refunded', refunded_amount: money(150) } }],
  webhook: {
    genuine: ({ notificationToken }) => ({ body: JSON.stringify({ order_id: id, order_reference_id: 'order-123', event_type: 'order_captured', data: { capture_id: 'cap-1' } }), headers: { authorization: `Bearer ${token(notificationToken!)}` } }),
    replies: [{ json: order('fully_captured', 150) }], type: 'payment.succeeded', secret: 'notificationToken', tampered: () => [],
  },
};
export default fixture;
