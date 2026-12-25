// Hosts, signed fields and the order inquiry follow the Geidea client of @rawasi/payments (MIT), checked against
// docs.geidea.net. The callback's signature is the one in Geidea's callback guide.
import { randomBytes } from 'node:crypto';
import { PaymentError } from '../errors.ts';
import { fromDecimal, toDecimal } from '../money.ts';
import type { Address, Connector, ConnectorContext, PaymentStatus, ProviderPayment } from '../types.ts';
import { compact, hmacBase64, obj, parseWebhookJson, rejectWebhook, sameSecret, str, upper, type Json } from '../util.ts';

const REGION: Record<string, { api: string; page: string; currency: string }> = {
  SA: { api: 'https://api.ksamerchant.geidea.net', page: 'https://www.ksamerchant.geidea.net/hpp/checkout/', currency: 'SAR' },
  EG: { api: 'https://api.merchant.geidea.net', page: 'https://www.merchant.geidea.net/hpp/checkout/', currency: 'EGP' },
  AE: { api: 'https://api.geidea.ae', page: 'https://payments.geidea.ae/hpp/checkout/', currency: 'AED' },
};
const ALPHA3: Record<string, string> = { SA: 'SAU', AE: 'ARE', KW: 'KWT', BH: 'BHR', QA: 'QAT', OM: 'OMN', EG: 'EGY', JO: 'JOR' };
const PAID: Record<string, PaymentStatus> = { paid: 'succeeded', captured: 'succeeded', authorized: 'authorized', refunded: 'refunded', partiallyrefunded: 'partially_refunded', cancelled: 'voided', canceled: 'voided', voided: 'voided' };

const region = (context: ConnectorContext) => REGION[context.credentials['region']!]!;
const sign = (context: ConnectorContext, ...parts: string[]) => hmacBase64('sha256', context.credentials['apiPassword']!, parts.join(''));

async function call(context: ConnectorContext, path: string, json?: Json): Promise<Json> {
  const { publicKey, apiPassword } = context.credentials;
  const response = await context.http({ url: region(context).api + path, mutation: json !== undefined, ...(json ? { json } : {}), headers: { authorization: `Basic ${Buffer.from(`${publicKey}:${apiPassword}`).toString('base64')}` } });
  const { responseCode, detailedResponseCode, detailedResponseMessage, responseMessage } = response.body;
  if (!response.ok || (json && str(responseCode) !== '000')) {
    const unreadable = response.ok && !str(responseCode);
    throw context.fail(response, str(detailedResponseMessage) ?? str(responseMessage) ?? 'request refused', { providerCode: [str(responseCode), str(detailedResponseCode)].filter(Boolean).join('.') || undefined, ...(unreadable ? { code: 'ambiguous_outcome' as const } : response.ok ? { code: 'invalid_request' as const } : {}) });
  }
  return response.body;
}

/** `2/21/2024 5:16:48 AM`, in UTC, as Geidea writes it. It is signed, so it has to be the same text. */
function timestamp(now: number): string {
  const date = new Date(now);
  const hours = date.getUTCHours();
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getUTCMonth() + 1}/${date.getUTCDate()}/${date.getUTCFullYear()} ${hours % 12 || 12}:${two(date.getUTCMinutes())}:${two(date.getUTCSeconds())} ${hours < 12 ? 'AM' : 'PM'}`;
}

/** `order-123-1a2b3c4d`: an order can be tried more than once, and Geidea finds payments by this. */
const referenceOf = (id: string) => id.replace(/-[0-9a-f]{8}$/, '');

function toPayment(order: Json, id: string): ProviderPayment {
  const currency = upper(order['currency']);
  const state = str(order['status'])?.toLowerCase();
  const detail = str(order['detailedStatus'])?.toLowerCase().replace('authorised', 'authorized') ?? '';
  const status: PaymentStatus = state === 'success' ? PAID[detail] ?? 'unknown' : state === 'failed' ? 'failed' : state === 'inprogress' ? 'requires_action' : 'unknown';
  return {
    id, status, currency, reference: referenceOf(id), amount: fromDecimal(order['totalAmount'] ?? order['amount'], currency),
    transactionId: ['authorized', 'succeeded', 'partially_refunded', 'refunded'].includes(status) ? `ord_${str(order['orderId'])}` : undefined,
    amountRefunded: fromDecimal(order['totalRefundedAmount'], currency) || undefined,
    ...(status === 'failed' ? { failure: { code: 'declined' as const, message: str(order['detailedStatus']) ?? 'The payment failed' } } : {}),
    raw: order,
  };
}

async function retrieve(id: string, context: ConnectorContext): Promise<ProviderPayment> {
  const byOrder = id.startsWith('ord_');
  try {
    const { order } = await call(context, byOrder ? `/pgw/api/v1/direct/order/${encodeURIComponent(id.slice(4))}` : `/pgw/api/v1/direct/order?MerchantReferenceId=${encodeURIComponent(id)}`);
    const found = obj(order);
    if (str(found['orderId'])) return toPayment(found, byOrder ? str(found['merchantReferenceId']) ?? id : id);
  } catch (error) {
    if (!(error instanceof PaymentError && error.code === 'not_found')) throw error;
  }
  if (byOrder) throw context.fail(undefined, 'knows no such order', { code: 'not_found' });
  // There is no order until the customer tries to pay.
  return { id, status: 'requires_action', reference: referenceOf(id), raw: undefined };
}

const address = (value: Address | undefined) => value && compact({ country: ALPHA3[value.country ?? ''] ?? value.country, city: value.city, street: value.line1, postalCode: value.postalCode });

const connector: Connector = {
  id: 'geidea',
  name: 'Geidea',
  credentials: [
    { name: 'apiPassword', description: 'Gateway API password. Also signs requests and callbacks', required: true, primary: true },
    { name: 'publicKey', description: 'Merchant public key', required: true, secret: false },
    { name: 'region', description: 'Where the account is', required: true, secret: false, values: Object.keys(REGION) },
  ],
  capabilities: {
    checkout: 'redirect', countries: Object.keys(REGION), currencies: ['SAR', 'EGP', 'AED'], paymentMethods: ['card', 'visa', 'mastercard', 'amex', 'mada', 'meeza', 'apple_pay'], partialRefund: true,
    webhook: { verification: 'signature', registration: 'per_payment' },
  },
  requires: ['returnUrl', 'webhookUrl'],
  checkRequest: ({ currency }, credentials) => (currency === REGION[credentials['region']!]!.currency ? undefined : `takes ${REGION[credentials['region']!]!.currency} in ${credentials['region']}, not ${currency}`),

  async create(request, context) {
    const { currency, customer = {} } = request;
    const amount = toDecimal(request.amount, currency);
    const id = `${request.reference}-${randomBytes(4).toString('hex')}`;
    const time = timestamp(context.now());
    const { session } = await call(context, '/payment-intent/api/v2/direct/session', compact({
      amount: Number(amount), currency, timestamp: time, merchantReferenceId: id, signature: sign(context, context.credentials['publicKey']!, amount, currency, id, time),
      paymentOperation: 'Pay', language: request.locale === 'ar' ? 'ar' : 'en', callbackUrl: request.webhookUrl, returnUrl: request.returnUrl,
      customer: compact({ email: customer.email, firstName: customer.firstName, lastName: customer.lastName, address: compact({ billing: address(request.billing), shipping: address(request.shipping) }) }),
      appearance: { uiMode: 'redirection' },
    }));
    const page = str(obj(session)['id']);
    if (!page) throw context.fail(undefined, 'accepted the payment but returned no session', { code: 'ambiguous_outcome' });
    return { id, status: 'requires_action', amount: request.amount, currency, reference: request.reference, nextAction: { type: 'redirect', url: `${region(context).page}?${encodeURIComponent(page)}` }, raw: session };
  },

  retrieve,

  async refund({ id, amount, currency, idempotencyKey }, context) {
    if (!id.startsWith('ord_')) throw context.fail(undefined, 'needs the transactionId of a paid payment', { code: 'invalid_request' });
    const orderId = id.slice(4);
    const text = toDecimal(amount, currency);
    const time = timestamp(context.now());
    const raw = await call(context, '/pgw/api/v2/direct/refund', { orderId, refundAmount: Number(text), timestamp: time, signature: sign(context, time, context.credentials['publicKey']!, text, orderId) });
    return { id: `${orderId}.${idempotencyKey}`, status: 'succeeded', amount, currency, raw };
  },

  async verifyWebhook({ body }, context) {
    const callback = parseWebhookJson(body);
    const order = obj(callback['order']);
    const currency = upper(order['currency']) ?? '';
    const amount = fromDecimal(order['amount'], currency);
    const [orderId, status, reference, time] = [order['orderId'], order['status'], order['merchantReferenceId'], callback['timeStamp']].map((value) => str(value) ?? '') as [string, string, string, string];
    const expected = amount === undefined ? undefined : sign(context, context.credentials['publicKey']!, toDecimal(amount, currency), currency, orderId, status, reference, time);
    if (!sameSecret(str(callback['signature']), expected)) rejectWebhook();
    // Refunds and captures arrive in the same shape, so the order is read for its present state.
    return { id: `${orderId}:${status}:${str(order['detailedStatus']) ?? ''}:${str(order['totalRefundedAmount']) ?? ''}`, payment: await retrieve(reference, context), raw: callback };
  },
};

export default connector;
