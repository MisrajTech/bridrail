// Tabby answers in the shape of its API reference. Ids and keys are made up.
import tabby from '../../src/connectors/tabby.ts';
import type { ConformanceFixture } from '../../src/testing/index.ts';
import { instalmentOrder } from './shared/instalments.ts';

const id = '8f3a1b9e-1111-4222-8333-444455556666';
export const payment = (status: string, captures: object[] = [], refunds: object[] = []) => ({ id, created_at: '2026-12-01T10:00:00Z', status, is_test: true, amount: '150.00', currency: 'SAR', order: { reference_id: 'order-123' }, captures, refunds });
const captured = [{ id: 'cap-1', amount: '150.00', reference_id: 'c-1' }];

const fixture: ConformanceFixture = {
  connector: tabby,
  credentials: { secretKey: 'sk_test_tabby-0123456789', merchantCode: 'shop_sa', region: 'SA', webhookSecret: 'tabby-webhook-secret' },
  request: instalmentOrder,
  created: [{ json: { id: 'ses-1', status: 'created', payment: payment('CREATED'), configuration: { available_products: { installments: [{ web_url: 'https://checkout.tabby.sa/?sessionId=ses-1' }] }, products: { installments: { is_available: true, rejection_reason: null } } } } }],
  retrieved: {
    succeeded: [{ json: payment('CLOSED', captured) }], requires_action: [{ json: payment('CREATED') }], authorized: [{ json: payment('AUTHORIZED') }], voided: [{ json: payment('CLOSED') }], failed: [{ json: payment('REJECTED') }], expired: [{ json: payment('EXPIRED') }],
    partially_refunded: [{ json: payment('CLOSED', captured, [{ id: 'ref-1', amount: '50.00', reference_id: 'r-1' }]) }], refunded: [{ json: payment('CLOSED', captured, [{ id: 'ref-1', amount: '150.00', reference_id: 'r-1' }]) }], unknown: [{ json: payment('SOMETHING') }],
  },
  webhook: {
    genuine: ({ webhookSecret }) => ({ body: JSON.stringify({ ...payment('closed', captured) }), headers: { 'X-Auth-Key': webhookSecret! } }),
    replies: [{ json: payment('CLOSED', captured) }], type: 'payment.succeeded', secret: 'webhookSecret', tampered: () => [],
  },
};
export default fixture;
