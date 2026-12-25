// Statuses, the credential header, follow-up operations and the webhook signature follow the noon connector
// in Juspay's connector-service (Apache-2.0). That one sends card numbers; this one uses noon's hosted page,
// from noon's own documentation, so none pass through here.
import { fromDecimal, toDecimal } from '../money.ts';
import type { Connector, ConnectorContext, PaymentStatus, ProviderPayment, RefundStatus } from '../types.ts';
import { compact, first, hmacBase64, obj, parseWebhookJson, rejectWebhook, sameSecret, str, upper, webhookSecret, type Json } from '../util.ts';

const STATUS: Record<string, PaymentStatus> = {
  INITIATED: 'requires_action', PAYMENT_INFO_ADDED: 'requires_action', AUTHENTICATED: 'requires_action', '3DS_ENROLL_INITIATED': 'requires_action', '3DS_ENROLL_CHECKED': 'requires_action', '3DS_RESULT_VERIFIED': 'processing',
  PENDING: 'processing', MARKED_FOR_REVIEW: 'processing', AUTHORIZED: 'authorized', CAPTURED: 'succeeded', PARTIALLY_CAPTURED: 'succeeded', PARTIALLY_REFUNDED: 'partially_refunded', REFUNDED: 'refunded',
  REVERSED: 'voided', CANCELLED: 'canceled', EXPIRED: 'expired', FAILED: 'failed', REJECTED: 'failed',
};
const REFUND: Record<string, RefundStatus> = { SUCCESS: 'succeeded', FAILED: 'failed', FAILURE: 'failed', PENDING: 'pending' };
const REGION: Record<string, string> = { AE: '', SA: '.sa', EG: '.eg' };
const NO_SUCH_ORDER = '19001';

async function call(context: ConnectorContext, path: string, json?: Json): Promise<Json | undefined> {
  const { businessId, applicationId, apiKey, region } = context.credentials;
  const response = await context.http({
    url: `https://api${context.environment === 'production' ? '' : '-test'}${REGION[region!]}.noonpayments.com/payment/v1/order${path}`, mutation: json !== undefined, ...(json ? { json } : {}),
    headers: { authorization: `Key ${Buffer.from(`${businessId}.${applicationId}:${apiKey}`).toString('base64')}` },
  });
  const code = str(response.body['resultCode']);
  if (json === undefined && code === NO_SUCH_ORDER) return undefined;
  if (!response.ok || (code ?? '0') !== '0') throw context.fail(response, str(response.body['message']) ?? 'request refused', { providerCode: code, ...(response.ok ? { code: 'invalid_request' as const } : {}) });
  return obj(response.body['result']);
}

function toPayment(result: Json): ProviderPayment {
  const order = obj(result['order']);
  const status = STATUS[str(order['status']) ?? ''] ?? 'unknown';
  const currency = upper(order['currency']);
  const id = str(order['id']) ?? '';
  const captured = fromDecimal(order['totalCapturedAmount'], currency);
  const refunds = (Array.isArray(result['transactions']) ? result['transactions'] as Json[] : []).filter((entry) => entry['type'] === 'REFUND' && entry['status'] === 'SUCCESS');
  const page = str(obj(result['checkoutData'])['postUrl']);
  return {
    id, status, currency, reference: str(order['reference']),
    transactionId: ['authorized', 'succeeded', 'partially_refunded', 'refunded'].includes(status) ? id : undefined,
    // Part of an order may be captured. Without the figure the amount stays open instead of claiming all of it.
    amount: captured || (order['status'] === 'PARTIALLY_CAPTURED' ? undefined : fromDecimal(order['amount'], currency)),
    amountRefunded: refunds.length > 0 ? refunds.reduce((sum, entry) => sum + (fromDecimal(entry['amount'], currency) ?? 0), 0) : undefined,
    ...(status === 'requires_action' && page ? { nextAction: { type: 'redirect' as const, url: page } } : {}),
    ...(status === 'failed' ? { failure: { code: 'declined' as const, message: str(order['errorMessage']) ?? 'Declined', ...compact({ providerCode: str(order['errorCode']) }) } } : {}),
    raw: result,
  };
}

const read = async (path: string, context: ConnectorContext) => {
  const result = await call(context, path);
  return result && str(obj(result['order'])['id']) ? toPayment(result) : undefined;
};
const retrieve = async (id: string, context: ConnectorContext) => {
  const payment = await read(`/${encodeURIComponent(id)}`, context);
  if (!payment) throw context.fail(undefined, 'knows no such order', { code: 'not_found' });
  return payment;
};
const change = async (apiOperation: string, order: Json, transaction: Json | undefined, context: ConnectorContext) => obj(await call(context, '', compact({ apiOperation, order, transaction })));

const connector: Connector = {
  id: 'noon',
  name: 'noon payments',
  credentials: [
    { name: 'apiKey', description: 'API key of the application', required: true, primary: true },
    { name: 'businessId', description: 'Business identifier', required: true, secret: false },
    { name: 'applicationId', description: 'Application identifier', required: true, secret: false },
    { name: 'region', description: 'Where the account is', required: true, secret: false, values: Object.keys(REGION) },
    { name: 'orderCategory', description: 'Order category set up for the account. Default "pay"', secret: false },
    { name: 'webhookSecret', description: 'Secret key of the webhook' },
  ],
  capabilities: {
    checkout: 'redirect', countries: ['AE', 'SA', 'EG'], currencies: ['AED', 'SAR', 'EGP', 'USD'], paymentMethods: ['card', 'visa', 'mastercard', 'amex', 'mada', 'apple_pay', 'google_pay'],
    authorize: true, partialCapture: true, partialRefund: true,
    webhook: { verification: 'signature', registration: 'dashboard' },
  },
  requires: ['returnUrl'],

  async create(request, context) {
    const { amount, currency, billing } = request;
    const result = obj(await call(context, '', {
      apiOperation: 'INITIATE',
      order: { amount: toDecimal(amount, currency), currency, reference: request.reference, category: context.credentials['orderCategory'] ?? 'pay', channel: 'web', name: (request.description ?? request.reference).replace(/\s+/g, ' ').trim().slice(0, 50).trim() },
      configuration: compact({ returnUrl: request.returnUrl, locale: request.locale, paymentAction: request.capture ? 'SALE' : 'AUTHORIZE' }),
      ...(billing ? { billing: { address: compact({ street: billing.line1, city: billing.city, stateProvince: billing.state, country: billing.country, postalCode: billing.postalCode }) } } : {}),
    }));
    const payment = toPayment(result);
    if (!payment.id || !payment.nextAction) throw context.fail(undefined, 'accepted the order but returned no payment page', { code: 'ambiguous_outcome' });
    return payment;
  },

  retrieve,
  findByReference: (reference, context) => read(`/getbyreference/${encodeURIComponent(reference)}`, context),

  async capture({ id, amount, currency, idempotencyKey }, context) {
    return toPayment(await change('CAPTURE', { id }, { amount: toDecimal(amount, currency), currency, transactionReference: idempotencyKey }, context));
  },

  async void({ id }, context) {
    const payment = toPayment(await change('REVERSE', { id }, undefined, context));
    if (payment.status === 'authorized') throw context.fail(undefined, 'did not release the money', { code: 'invalid_request' });
    return payment;
  },

  async refund({ id, amount, currency, idempotencyKey }, context) {
    const raw = await change('REFUND', { id }, { amount: toDecimal(amount, currency), currency, transactionReference: idempotencyKey }, context);
    const transaction = obj(raw['transaction']);
    if (!str(transaction['id'])) throw context.fail(undefined, 'accepted the refund but returned no id for it', { code: 'ambiguous_outcome' });
    // noon looks refunds up through their order.
    return { id: `${id}.${transaction['id']}`, status: REFUND[str(transaction['status']) ?? ''] ?? 'unknown', amount, currency, raw };
  },

  async retrieveRefund(id, context) {
    const [order = '', ...rest] = id.split('.');
    const { raw, currency } = await retrieve(order, context);
    const entry = first(((obj(raw)['transactions'] ?? []) as Json[]).filter((transaction) => str(transaction['id']) === rest.join('.')));
    if (!entry) throw context.fail(undefined, 'knows no such refund', { code: 'not_found' });
    return { id, paymentId: order, status: REFUND[str(entry['status']) ?? ''] ?? 'unknown', amount: fromDecimal(entry['amount'], currency), currency, raw: entry };
  },

  async verifyWebhook({ body }, context) {
    const secret = webhookSecret(context.credentials['webhookSecret'], 'webhookSecret');
    const event = parseWebhookJson(body);
    const signed = ['orderId', 'orderStatus', 'eventId', 'eventType', 'timeStamp'].map((field) => str(event[field]) ?? '');
    if (!sameSecret(str(event['signature']), hmacBase64('sha512', secret, signed.join(',')))) rejectWebhook();
    // The amount and your reference are not signed, so noon is asked for them.
    return { id: signed[2]!, payment: await retrieve(signed[0]!, context), raw: event };
  },
};

export default connector;
