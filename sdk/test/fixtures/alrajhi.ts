// The bank answers in the shape the two MIT clients read. Ids and keys are made up.
import { createCipheriv, createDecipheriv } from 'node:crypto';
import alrajhi from '../../src/connectors/alrajhi.ts';
import type { ConformanceFixture, FakeCall } from '../../src/testing/index.ts';

const credentials = { tranportalId: 'IPAY1abc', tranportalPassword: 'tranportal-password-1', resourceKey: '12345678901234567890123456789012', webhookSecret: 'my-notification-token' };
const seal = (data: object) => { const c = createCipheriv('aes-256-cbc', credentials.resourceKey, 'PGKEYENCDECIVSPC'); return Buffer.concat([c.update(JSON.stringify([data])), c.final()]).toString('hex').toUpperCase(); };
const asked = (call: FakeCall) => { const d = createDecipheriv('aes-256-cbc', credentials.resourceKey, 'PGKEYENCDECIVSPC'); return JSON.parse(d.update(call.json[0].trandata, 'hex', 'utf8') + d.final('utf8'))[0]; };
/** The bank repeats the tracking number it was asked about, and knows only the payments it made. */
export const answer = (result: string, extra = {}) => ({ json: (call: FakeCall) => !/^(order-123-[0-9a-f]{8}|R-.+)$/.test(asked(call).trackId) ? [{ status: '2', error: 'IPAY0100048', errorText: 'No such transaction' }] : [{ status: '1', error: null, errorText: null, trandata: seal({ result, amt: '150.00', trackId: asked(call).trackId, transId: '202635012345678', paymentId: '600202600000000001', authRespCode: result === 'CAPTURED' ? '00' : '51', ...extra }) }] });
const notice = { type: 'PAYMENT', result: [{ status: 'CAPTURED' }], payLoad: [{ paymentId: '600202600000000001', trackId: 'order-123-1a2b3c4d', transId: '202635012345678', amt: '150.00' }] };

const fixture: ConformanceFixture = {
  connector: alrajhi, credentials,
  request: { amount: 15000, currency: 'SAR', reference: 'order-123', returnUrl: 'https://shop.example/return' },
  created: [{ json: [{ status: '1', result: '600202600000000001:https://securepayments.alrajhibank.com.sa/pg/paymentpage.htm', error: null, errorText: null }] }],
  retrieved: { succeeded: [answer('CAPTURED')], failed: [answer('NOT CAPTURED')], processing: [answer('HOST TIMEOUT')], voided: [answer('VOIDED')], canceled: [answer('CANCELED')], unknown: [answer('SUCCESS')] },
  refunded: [answer('CAPTURED', { transId: '202635099999999' })],
  webhook: {
    genuine: ({ webhookSecret }) => ({ body: JSON.stringify([notice]), headers: {}, url: `https://shop.example/webhooks/alrajhi?token=${webhookSecret}` }),
    replies: [answer('CAPTURED')], type: 'payment.succeeded', secret: 'webhookSecret', proofOutsideHeaders: true, tampered: () => ['[{}]', '{"trandata":"00"}'],
  },
};
export default fixture;
