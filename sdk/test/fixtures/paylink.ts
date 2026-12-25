// Paylink answers in the shape of its documentation. Ids and keys are made up.
import paylink from '../../src/connectors/paylink.ts';
import type { ConformanceFixture } from '../../src/testing/index.ts';

const token = { json: { id_token: 'paylink-session-token' } };
export const invoice = (orderStatus: string, extra = {}) => ({ json: { gatewayOrderRequest: { orderNumber: 'order-123', amount: 150, currency: 'SAR' }, amount: 150, transactionNo: '1716194603030', orderStatus, paymentErrors: null, url: 'https://paymentpilot.paylink.sa/pay/info/1716194603030', success: true, paymentReceipt: null, ...extra } });

const fixture: ConformanceFixture = {
  connector: paylink, credentials: { secretKey: 'paylink-secret-0123456789', apiId: 'APP_ID_1', webhookSecret: 'paylink-webhook-token' },
  request: { amount: 15000, currency: 'SAR', reference: 'order-123', returnUrl: 'https://shop.example/return', customer: { firstName: 'Noura', lastName: 'Alqahtani', phone: '+966501234567' } },
  created: [token, invoice('Pending')],
  retrieved: { succeeded: [token, invoice('Paid', { paymentReceipt: { receiptUrl: 'x' } })], requires_action: [token, invoice('Pending')], canceled: [token, invoice('Canceled')], refunded: [token, invoice('Canceled', { paymentReceipt: { receiptUrl: 'x' } })], unknown: [token, invoice('Other')] },
  webhook: {
    genuine: ({ webhookSecret }) => ({ body: JSON.stringify({ amount: 150, merchantEmail: 'shop@example.com', transactionNo: '1716194603030', merchantOrderNumber: 'order-123', orderStatus: 'Paid', apiVersion: 'v2', paymentType: 'mada' }), headers: { authorization: `Bearer ${webhookSecret}` } }),
    replies: [token, invoice('Paid')], type: 'payment.succeeded', secret: 'webhookSecret', tampered: () => [],
  },
};
export default fixture;
