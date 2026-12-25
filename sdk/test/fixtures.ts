// Provider answers in the shape of their documentation and SDK samples. All ids and keys are made up.
// Signatures are computed here from each provider's documented formula with plain node:crypto, not with
// the connector's own helpers, so a mistake in a connector does not hide itself.
import { createCipheriv, createHash, createHmac } from 'node:crypto';
import aps from '../src/connectors/aps.ts';
import checkout from '../src/connectors/checkout.ts';
import hyperpay from '../src/connectors/hyperpay.ts';
import iyzico from '../src/connectors/iyzico.ts';
import mock from '../src/connectors/mock.ts';
import moyasar from '../src/connectors/moyasar.ts';
import myfatoorah from '../src/connectors/myfatoorah.ts';
import paymob from '../src/connectors/paymob.ts';
import paytabs from '../src/connectors/paytabs.ts';
import tap from '../src/connectors/tap.ts';
import thawani from '../src/connectors/thawani.ts';
import type { ConformanceFixture } from '../src/testing/index.ts';
import type { CreatePaymentRequest } from '../src/types.ts';

const hmac = (algorithm: string, key: string, data: string, encoding: 'hex' | 'base64' = 'hex') => createHmac(algorithm, key).update(data).digest(encoding);
const swap = (from: string, to: string) => (body: string) => [body.replace(from, to)];

export const request: CreatePaymentRequest = {
  amount: 15000, currency: 'SAR', reference: 'order-123', description: 'Order 123',
  returnUrl: 'https://shop.example/return', webhookUrl: 'https://shop.example/webhooks',
  customer: { firstName: 'Noura', lastName: 'Alqahtani', email: 'noura@example.com', phone: '+966501234567' },
  billing: { line1: 'King Fahd Road', city: 'Riyadh', country: 'SA' },
};

// --- Moyasar -------------------------------------------------------------------------------------
const moyasarPayment = (status: string, extra = {}) => ({
  id: 'b6c0f8a2-1111-4222-8333-444455556666', status, amount: 15000, fee: 0, currency: 'SAR', refunded: 0, captured: 0, invoice_id: 'inv-1',
  source: { type: 'creditcard', company: 'mada', message: status === 'failed' ? 'INSUFFICIENT FUNDS' : 'APPROVED' }, metadata: null, ...extra,
});
const moyasarInvoice = (status: string, payments: object[] = []) => ({
  id: 'inv-1', status, amount: 15000, currency: 'SAR', description: 'Order 123', url: 'https://checkout.moyasar.com/invoices/inv-1', metadata: { reference: 'order-123' }, payments,
});
export const moyasarFixture: ConformanceFixture = {
  connector: moyasar, credentials: { secretKey: 'sk_test_moyasar0123456789', webhookSecret: 'moyasar-webhook-secret' }, request,
  created: [{ status: 201, json: moyasarInvoice('initiated') }],
  retrieved: {
    succeeded: [{ json: moyasarInvoice('paid', [moyasarPayment('failed'), moyasarPayment('paid')]) }],
    requires_action: [{ json: moyasarInvoice('initiated', [moyasarPayment('failed')]) }],
    partially_refunded: [{ json: moyasarInvoice('paid', [moyasarPayment('refunded', { refunded: 5000 })]) }],
    refunded: [{ json: moyasarInvoice('refunded', [moyasarPayment('refunded', { refunded: 15000 })]) }],
    expired: [{ json: moyasarInvoice('expired') }],
    unknown: [{ json: moyasarInvoice('something_new') }],
  },
  refunded: [{ json: moyasarPayment('refunded', { refunded: 15000 }) }],
  webhook: {
    genuine: ({ webhookSecret }) => ({ body: JSON.stringify({ id: 'evt-1', type: 'payment_paid', created_at: '2026-01-01T00:00:00Z', secret_token: webhookSecret, account_name: 'Shop', live: false, data: moyasarPayment('paid') }), headers: {} }),
    replies: [{ json: moyasarInvoice('paid', [moyasarPayment('paid')]) }], type: 'payment.succeeded', secret: 'webhookSecret',
    tampered: swap('moyasar-webhook-secret', 'moyasar-webhook-secre1'), proofOutsideHeaders: true,
  },
};

// --- Tap -----------------------------------------------------------------------------------------
const tapCharge = (status: string, extra = {}) => ({
  id: 'chg_TS01A1', object: 'charge', live_mode: false, status, amount: 150, currency: 'SAR',
  transaction: { created: '1767225600000', url: 'https://checkout.payments.tap.company?token=t1' },
  reference: { gateway: 'gw_1', payment: 'pay_1', transaction: 'order-123', order: 'order-123' },
  response: { code: status === 'CAPTURED' ? '000' : '505', message: status === 'CAPTURED' ? 'Captured' : 'Declined, Insufficient Funds' },
  customer: { id: 'cus_1', first_name: 'Noura' }, redirect: { status: 'PENDING', url: 'https://shop.example/return' }, ...extra,
});
export const tapFixture: ConformanceFixture = {
  connector: tap, credentials: { secretKey: 'sk_test_tap0123456789' }, request,
  created: [{ json: tapCharge('INITIATED') }],
  retrieved: {
    succeeded: [{ json: tapCharge('CAPTURED') }], failed: [{ json: tapCharge('DECLINED') }], processing: [{ json: tapCharge('IN_PROGRESS') }],
    canceled: [{ json: tapCharge('CANCELLED') }], expired: [{ json: tapCharge('ABANDONED') }], unknown: [{ json: tapCharge('UNKNOWN') }],
  },
  refunded: [{ json: { id: 're_1', object: 'refund', status: 'PENDING', amount: 150, currency: 'SAR', charge_id: 'chg_TS01A1' } }],
  webhook: {
    genuine: ({ secretKey }) => ({
      body: JSON.stringify(tapCharge('CAPTURED')),
      headers: { hashstring: hmac('sha256', secretKey!, 'x_idchg_TS01A1x_amount150.00x_currencySARx_gateway_referencegw_1x_payment_referencepay_1x_statusCAPTUREDx_created1767225600000') },
    }),
    replies: [{ json: tapCharge('CAPTURED') }], type: 'payment.succeeded', secret: 'secretKey',
    tampered: (body) => [body.replace('"amount":150', '"amount":15'), body.replace('"CAPTURED"', '"INITIATED"'), body.replace('chg_TS01A1', 'chg_TS01A2')],
  },
};

// --- PayTabs -------------------------------------------------------------------------------------
const paytabsResult = (status: string, extra = {}) => ({
  tran_ref: 'TST2600100001', tran_type: 'Sale', cart_id: 'order-123', cart_currency: 'SAR', cart_amount: '150.00', tran_currency: 'SAR', tran_total: '150.00',
  payment_result: { response_status: status, response_code: status === 'A' ? 'G12345' : '316', response_message: status === 'A' ? 'Authorised' : 'Insufficient funds' },
  payment_info: { payment_method: 'Visa', card_scheme: 'Visa', payment_description: '4111 11## #### 1111' }, ...extra,
});
export const paytabsFixture: ConformanceFixture = {
  connector: paytabs, credentials: { serverKey: 'SKEYpaytabs0123456789', profileId: '70303', region: 'SA' }, request,
  created: [{ json: { tran_ref: 'TST2600100001', tran_type: 'Sale', cart_id: 'order-123', cart_currency: 'SAR', cart_amount: '150.00', redirect_url: 'https://secure.paytabs.sa/payment/page/ABC' } }],
  retrieved: {
    succeeded: [{ json: paytabsResult('A') }], failed: [{ json: paytabsResult('D') }], processing: [{ json: paytabsResult('H') }],
    expired: [{ json: paytabsResult('X') }], authorized: [{ json: paytabsResult('A', { tran_type: 'Auth' }) }], unknown: [{ json: paytabsResult('Z') }],
  },
  refunded: [{ json: paytabsResult('A', { tran_ref: 'TST2600100002', tran_type: 'Refund', previous_tran_ref: 'TST2600100001' }) }],
  webhook: {
    genuine: ({ serverKey }) => { const body = JSON.stringify(paytabsResult('A')); return { body, headers: { Signature: hmac('sha256', serverKey!, body) } }; },
    type: 'payment.succeeded', secret: 'serverKey', tampered: swap('"150.00"', '"1.00"'),
  },
};

// --- HyperPay ------------------------------------------------------------------------------------
const oppwa = (code: string, extra = {}) => ({
  id: '8ac7a4a19a00000001', paymentType: 'DB', paymentBrand: 'VISA', amount: '150.00', currency: 'SAR', merchantTransactionId: 'order-123',
  result: { code, description: code.startsWith('000') ? 'Request successfully processed' : 'transaction declined' }, ...extra,
});
const hyperpayKey = 'a'.repeat(64);
export const hyperpayFixture: ConformanceFixture = {
  connector: hyperpay, credentials: { accessToken: 'OGFjN2E0hyperpay0123456789', entityId: '8ac7a4c7000001', madaEntityId: '8ac7a4c7000002', webhookSecret: hyperpayKey }, request,
  created: [{ json: { id: 'CHK1.uat01-vm-tx01', integrity: 'sha384-abc', result: { code: '000.200.100', description: 'successfully created checkout' } } }],
  retrieved: {
    succeeded: [{ json: oppwa('000.100.110') }], failed: [{ status: 400, json: oppwa('800.100.155') }], requires_action: [{ json: oppwa('000.200.000') }],
    processing: [{ json: oppwa('800.400.500') }], authorized: [{ json: oppwa('000.100.110', { paymentType: 'PA' }) }], unknown: [{ json: oppwa('900.100.300') }],
  },
  refunded: [{ json: oppwa('000.100.110', { id: '8ac7a4a19a00000002', paymentType: 'RF' }) }],
  webhook: {
    genuine: ({ webhookSecret }) => {
      const iv = Buffer.alloc(12, 7);
      const cipher = createCipheriv('aes-256-gcm', Buffer.from(webhookSecret!, 'hex'), iv);
      const body = Buffer.concat([cipher.update(JSON.stringify({ type: 'PAYMENT', payload: oppwa('000.100.110', { ndc: 'CHK1.uat01-vm-tx01' }) })), cipher.final()]).toString('hex');
      return { body, headers: { 'X-Initialization-Vector': iv.toString('hex'), 'X-Authentication-Tag': cipher.getAuthTag().toString('hex') } };
    },
    type: 'payment.succeeded', secret: 'webhookSecret', tampered: (body) => [(body[0] === '0' ? '1' : '0') + body.slice(1), body.slice(2)],
  },
};

// --- MyFatoorah ----------------------------------------------------------------------------------
const kwd = { ...request, currency: 'KWD', customer: { ...request.customer, phone: '+96550001234' } };
const envelope = (Data: unknown) => ({ IsSuccess: true, Message: '', ValidationErrors: null, Data });
const invoice = (InvoiceStatus: string) => envelope({ InvoiceId: 915102, InvoiceStatus, InvoiceValue: 15, CustomerReference: 'order-123', InvoiceTransactions: [] });
export const myfatoorahFixture: ConformanceFixture = {
  connector: myfatoorah, credentials: { apiToken: 'mf-token-0123456789', country: 'KW', webhookSecret: 'mf-webhook-secret' }, request: kwd,
  created: [{ json: envelope({ InvoiceId: 915102, PaymentURL: 'https://demo.myfatoorah.com/pay/915102', CustomerReference: 'order-123' }) }],
  retrieved: { succeeded: [{ json: invoice('Paid') }], requires_action: [{ json: invoice('Pending') }], canceled: [{ json: invoice('Canceled') }], unknown: [{ json: invoice('Other') }] },
  refunded: [{ json: envelope({ RefundId: 22202 }) }],
  webhook: {
    genuine: ({ webhookSecret }) => ({
      body: JSON.stringify({ Event: { Id: 'e-1', Reference: 'WH-626519', Name: 'PAYMENT_STATUS_CHANGED' }, Data: { Invoice: { Id: 915102, Status: 'PAID', ExternalIdentifier: 'order-123' }, Transaction: { Status: 'SUCCESS', PaymentId: '07076409988323998875' }, Amount: { BaseCurrency: 'KWD', ValueInBaseCurrency: 15 } } }),
      headers: { 'MyFatoorah-Signature': hmac('sha256', webhookSecret!, 'Invoice.Id=915102,Invoice.Status=PAID,Transaction.Status=SUCCESS,Transaction.PaymentId=07076409988323998875,Invoice.ExternalIdentifier=order-123', 'base64') },
    }),
    replies: [{ json: invoice('Paid') }], type: 'payment.succeeded', secret: 'webhookSecret',
    tampered: (body) => [body.replace('"PAID"', '"PENDING"'), body.replace('915102', '915103'), body.replace('order-123', 'order-124')],
  },
};

// --- Paymob --------------------------------------------------------------------------------------
const egp = { ...request, currency: 'EGP', customer: { ...request.customer, phone: '+201001234567' }, billing: { ...request.billing, country: 'EG' } };
const paymobTransaction = (flags: object) => ({
  id: 2556706, pending: false, amount_cents: 15000, success: true, is_auth: false, is_capture: false, is_standalone_payment: true, is_voided: false, is_refunded: false, is_3d_secure: true,
  integration_id: 6741, has_parent_transaction: false, created_at: '2026-03-25T18:39:44.719228', currency: 'EGP', error_occured: false, owner: 4705,
  order: { id: 4778239, merchant_order_id: 'order-123' }, source_data: { pan: '2346', type: 'card', sub_type: 'MasterCard' }, data: { message: 'Approved' }, ...flags,
});
export const paymobFixture: ConformanceFixture = {
  connector: paymob, request: egp,
  credentials: { secretKey: 'egy_sk_test_paymob0123456789', publicKey: 'egy_pk_test_1', integrationIds: '4569876, card', region: 'EG', webhookSecret: 'PAYMOBHMACSECRET', legacyApiKey: 'ZXlKaGJHY2lPaUpJVXpV' },
  created: [{ status: 201, json: { id: 'pi_test_1', intention_order_id: 4778239, client_secret: 'egy_csk_test_1', status: 'intended' } }],
  retrieved: {
    succeeded: [{ json: { token: 'auth-token' } }, { json: paymobTransaction({}) }],
    failed: [{ json: { token: 'auth-token' } }, { json: paymobTransaction({ success: false, data: { message: 'Do not honour' } }) }],
    processing: [{ json: { token: 'auth-token' } }, { json: paymobTransaction({ success: false, pending: true }) }],
    requires_action: [{ json: { token: 'auth-token' } }, { status: 404, json: { detail: 'Not found.' } }],
    authorized: [{ json: { token: 'auth-token' } }, { json: paymobTransaction({ is_auth: true }) }],
    partially_refunded: [{ json: { token: 'auth-token' } }, { json: paymobTransaction({ is_refunded: true, refunded_amount_cents: 5000 }) }],
  },
  refunded: [{ json: paymobTransaction({ id: 2556999, is_refund: true, has_parent_transaction: true }) }],
  webhook: {
    genuine: ({ webhookSecret }) => ({
      body: JSON.stringify({ type: 'TRANSACTION', obj: paymobTransaction({}) }), headers: {},
      // The order of Paymob's own worked example.
      url: `/webhooks/paymob?hmac=${hmac('sha512', webhookSecret!, '150002026-03-25T18:39:44.719228EGPfalsefalse25567066741truefalsefalsefalsetruefalse47782394705false2346MasterCardcardtrue')}`,
    }),
    replies: [{ json: paymobTransaction({}) }], type: 'payment.succeeded', secret: 'webhookSecret', proofOutsideHeaders: true,
    tampered: (body) => [body.replace('"amount_cents":15000', '"amount_cents":1'), body.replace('"success":true', '"success":false'), body.replace('"id":2556706', '"id":2556707')],
  },
};

// --- Checkout.com --------------------------------------------------------------------------------
const aed = { ...request, currency: 'AED', billing: { ...request.billing, country: 'AE' } };
const ckoPayment = (status: string, extra = {}) => ({ id: 'pay_y3oqhf46pyzuxjbcn2giaqnb44', amount: 15000, currency: 'AED', status, reference: 'order-123', response_code: status === 'Declined' ? '20051' : '10000', response_summary: status === 'Declined' ? 'Insufficient Funds' : 'Approved', balances: { total_captured: status === 'Authorized' ? 0 : 15000, total_refunded: 0 }, ...extra });
const ckoPage = (status: string) => ({ id: 'hpp_xGQBg0AXl3cM', status, payment_id: status === 'Payment Received' ? 'pay_y3oqhf46pyzuxjbcn2giaqnb44' : 'undefined', amount: 15000, currency: 'AED', reference: 'order-123' });
export const checkoutFixture: ConformanceFixture = {
  connector: checkout, credentials: { secretKey: 'sk_sbox_abcdefghijklmnopqrstuvwxyza', subdomain: 'vkuhvk4v', webhookSecret: 'cko-webhook-secret' }, request: aed,
  created: [{ status: 201, json: { id: 'hpp_xGQBg0AXl3cM', reference: 'order-123', _links: { redirect: { href: 'https://pay.sandbox.checkout.com/page/hpp_xGQBg0AXl3cM' } } } }],
  retrieved: {
    succeeded: [{ json: ckoPage('Payment Received') }, { json: ckoPayment('Captured') }], requires_action: [{ json: ckoPage('Payment Pending') }], expired: [{ json: ckoPage('Expired') }],
    authorized: [{ json: ckoPage('Payment Received') }, { json: ckoPayment('Authorized') }], failed: [{ json: ckoPage('Payment Received') }, { json: ckoPayment('Declined') }], unknown: [{ json: ckoPage('New Status') }],
  },
  refunded: [{ status: 202, json: { action_id: 'act_refund1', reference: 'order-123' } }],
  webhook: {
    genuine: ({ webhookSecret }) => {
      const body = JSON.stringify({ id: 'evt_dj6tpkmbhew3bnl4n7sxzrfmsi', type: 'payment_captured', data: { id: 'pay_y3oqhf46pyzuxjbcn2giaqnb44', action_id: 'act_1', amount: 15000, currency: 'AED', status: 'Captured', reference: 'order-123' } });
      return { body, headers: { 'Cko-Signature': hmac('sha256', webhookSecret!, body) } };
    },
    type: 'payment.succeeded', secret: 'webhookSecret', tampered: swap('15000', '1'),
  },
};

// --- iyzico --------------------------------------------------------------------------------------
const lira = { ...request, currency: 'TRY', customer: { ...request.customer, phone: '+905350000000' }, billing: { line1: 'Nidakule Göztepe', city: 'Istanbul', country: 'Turkey' }, providerOptions: { iyzico: { identityNumber: '74300864791' } } };
const iyzicoSecret = 'sandbox-secret0123456789';
const iyzicoDetail = (paymentStatus: string, extra = {}) => ({
  status: 'success', paymentStatus, paymentId: '24259238', fraudStatus: 1, currency: 'TRY', basketId: 'order-123', price: 150, paidPrice: 150, token: 'tok-1', phase: 'AUTH',
  signature: hmac('sha256', iyzicoSecret, `${paymentStatus}:24259238:TRY:order-123::150:150:tok-1`), ...extra,
});
export const iyzicoFixture: ConformanceFixture = {
  connector: iyzico, credentials: { apiKey: 'sandbox-api0123456789', secretKey: iyzicoSecret }, request: lira,
  created: [{ json: { status: 'success', token: 'tok-1', paymentPageUrl: 'https://sandbox-cpp.iyzipay.com?token=tok-1&lang=en' } }],
  retrieved: {
    succeeded: [{ json: iyzicoDetail('SUCCESS') }], failed: [{ json: iyzicoDetail('FAILURE', { errorMessage: 'Not sufficient funds', errorCode: '10051' }) }],
    processing: [{ json: iyzicoDetail('SUCCESS', { fraudStatus: 0 }) }], requires_action: [{ json: iyzicoDetail('INIT_THREEDS') }], authorized: [{ json: iyzicoDetail('SUCCESS', { phase: 'PRE_AUTH' }) }], unknown: [{ json: iyzicoDetail('SOMETHING') }],
  },
  refunded: [{ json: { status: 'success', paymentId: '24259238', price: 150, currency: 'TRY', hostReference: 'mock00001' } }],
  webhook: {
    genuine: ({ secretKey }) => ({
      body: JSON.stringify({ paymentConversationId: 'order-123', merchantId: 1, token: 'tok-1', status: 'SUCCESS', iyziReferenceCode: 'ref-9', iyziEventType: 'CHECKOUT_FORM_AUTH', iyziEventTime: 1767225600000, iyziPaymentId: 24259238 }),
      headers: { 'X-IYZ-SIGNATURE-V3': hmac('sha256', secretKey!, `${secretKey}CHECKOUT_FORM_AUTH24259238tok-1order-123SUCCESS`) },
    }),
    replies: [{ json: iyzicoDetail('SUCCESS') }], type: 'payment.succeeded', secret: 'secretKey',
    tampered: (body) => [body.replace('"SUCCESS"', '"FAILURE"'), body.replace('tok-1', 'tok-2'), body.replace('24259238', '24259239')],
  },
};

// --- Thawani -------------------------------------------------------------------------------------
const omr = { ...request, currency: 'OMR' };
const session = (payment_status: string) => ({ success: true, code: 2000, description: 'ok', data: { session_id: 'checkout_abc', client_reference_id: 'order-123', payment_status, total_amount: 15000, currency: 'OMR', invoice: '20260228270008' } });
export const thawaniFixture: ConformanceFixture = {
  connector: thawani, credentials: { secretKey: 'thawani-secret-0123456789', publishableKey: 'thawani-pub', webhookSecret: 'thawani-webhook-secret' }, request: omr,
  created: [{ json: session('unpaid') }],
  retrieved: { succeeded: [{ json: session('paid') }], requires_action: [{ json: session('unpaid') }], canceled: [{ json: session('cancelled') }], unknown: [{ json: session('other') }] },
  refunded: [{ json: { success: true, data: [{ payment_id: 'p-0', status: 'Failed' }, { payment_id: 'p-1', status: 'successful' }] } }, { json: { success: true, data: { refund_id: 'r-1', payment_id: 'p-1', amount: 15000, status: 'successful' } } }],
  webhook: {
    genuine: ({ webhookSecret }) => {
      const body = JSON.stringify({ event_type: 'checkout.completed', data: session('paid').data });
      const timestamp = String(Math.floor(Date.now() / 1000));
      return { body, headers: { 'thawani-timestamp': timestamp, 'thawani-signature': hmac('sha256', webhookSecret!, `${body}-${timestamp}`) } };
    },
    type: 'payment.succeeded', secret: 'webhookSecret', tampered: swap('15000', '1'),
  },
};

// --- Amazon Payment Services ---------------------------------------------------------------------
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const apsFeedback = (phrase: string) => {
  const signed = 'amount=15000command=PURCHASEcurrency=SARcustomer_email=noura@example.comfort_id=169996200000merchant_reference=order-123-1a2b3c4dresponse_code=14000response_message=Successstatus=14';
  return JSON.stringify({ amount: '15000', response_code: '14000', merchant_reference: 'order-123-1a2b3c4d', command: 'PURCHASE', currency: 'SAR', customer_email: 'noura@example.com', fort_id: '169996200000', response_message: 'Success', status: '14', signature: sha256(phrase + signed + phrase) });
};
const apsStatus = (transaction_status: string, extra = {}) => ({ query_command: 'CHECK_STATUS', status: '12', response_code: '12000', response_message: 'Success', transaction_status, authorized_amount: '0', captured_amount: '15000', refunded_amount: '0', ...extra });
export const apsFixture: ConformanceFixture = {
  connector: aps, credentials: { accessCode: 'aps-access-0123456789', merchantIdentifier: 'MxvOupuG', requestPhrase: 'aps-request-phrase', responsePhrase: 'aps-response-phrase' }, request,
  created: [],
  retrieved: {
    succeeded: [{ json: apsStatus('14') }], failed: [{ json: apsStatus('13', { response_message: 'Insufficient funds' }) }], processing: [{ json: apsStatus('19') }],
    requires_action: [{ json: { status: '00', response_code: '00036', response_message: 'Transaction does not exist' } }], refunded: [{ json: apsStatus('06', { refunded_amount: '15000' }) }],
    partially_refunded: [{ json: apsStatus('06', { refunded_amount: '5000' }) }], unknown: [{ json: apsStatus('15') }],
  },
  refunded: [{ json: { command: 'REFUND', status: '06', response_code: '06000', response_message: 'Success', fort_id: '169996200001' } }],
  webhook: { genuine: ({ responsePhrase }) => ({ body: apsFeedback(responsePhrase!), headers: {} }), type: 'payment.succeeded', secret: 'responsePhrase', tampered: swap('"amount":"15000"', '"amount":"1"'), proofOutsideHeaders: true },
};

export const mockFixture: ConformanceFixture = {
  connector: mock, credentials: {}, request, created: [], network: false, retrieved: { succeeded: [{}] },
};

export const fixtures = [moyasarFixture, tapFixture, paytabsFixture, hyperpayFixture, myfatoorahFixture, paymobFixture, checkoutFixture, iyzicoFixture, thawaniFixture, apsFixture, mockFixture];
