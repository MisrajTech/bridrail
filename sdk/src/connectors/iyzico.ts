// Request signing and endpoints follow iyzico's own iyzipay-node (MIT); response and webhook signatures
// checked against docs.iyzico.com.
import { randomBytes } from 'node:crypto';
import { fromDecimal, toDecimal } from '../money.ts';
import type { Connector, ConnectorContext, PaymentStatus, ProviderPayment, ResolvedAmountRequest } from '../types.ts';
import { compact, eventId, hmacHex, obj, parseWebhookJson, rejectWebhook, sameSecret, str, upper, type Json } from '../util.ts';

export interface IyzicoOptions {
  /** The buyer's identity number, which iyzico requires. */
  identityNumber?: string;
  /** The buyer's IP address. */
  ip?: string;
  /** Defaults to `VIRTUAL`. `PHYSICAL` also sends the billing address as the shipping address. */
  itemType?: 'VIRTUAL' | 'PHYSICAL';
  category?: string;
  enabledInstallments?: number[];
}

const sign = (secretKey: string, values: unknown[]) => hmacHex('sha256', secretKey, values.map((value) => str(value) ?? '').join(':'));

async function call(context: ConnectorContext, path: string, body: Json, mutation: boolean) {
  const { apiKey = '', secretKey = '' } = context.credentials;
  const json = JSON.stringify(body);
  const random = randomBytes(8).toString('hex');
  const token = Buffer.from(`apiKey:${apiKey}&randomKey:${random}&signature:${hmacHex('sha256', secretKey, random + path + json)}`).toString('base64');
  const response = await context.http({
    url: `https://${context.environment === 'production' ? 'api' : 'sandbox-api'}.iyzipay.com${path}`, json, mutation,
    headers: { authorization: `IYZWSv2 ${token}`, 'x-iyzi-rnd': random },
  });
  // iyzico refuses with HTTP 200 and status "failure".
  if (response.body['status'] !== 'success') {
    if (response.ok && response.body['status'] === undefined) throw context.fail(response, 'gave an unreadable answer', mutation ? { code: 'ambiguous_outcome' } : {});
    throw context.fail(response, str(response.body['errorMessage']) ?? 'request refused', { code: 'invalid_request', providerCode: str(response.body['errorCode']) });
  }
  return response.body;
}

function toPayment(body: Json, id: string): ProviderPayment {
  const result = str(body['paymentStatus']);
  const fraud = Number(body['fraudStatus']);
  let status: PaymentStatus = 'unknown';
  if (result === 'SUCCESS') status = fraud === 1 ? (body['phase'] === 'PRE_AUTH' ? 'authorized' : 'succeeded') : fraud === 0 ? 'processing' : fraud === -1 ? 'failed' : 'unknown';
  else if (result === 'FAILURE') status = 'failed';
  else if (result === 'INIT_THREEDS' || result === 'CALLBACK_THREEDS') status = 'requires_action';
  const currency = upper(body['currency']);
  const paymentId = str(body['paymentId']);
  return {
    id, transactionId: paymentId && ['authorized', 'succeeded', 'processing'].includes(status) ? `pay_${paymentId}` : undefined, status,
    // `paidPrice` can include instalment interest; the order's own amount is `price`.
    amount: fromDecimal(body['price'], currency), currency, reference: str(body['basketId']),
    ...(status === 'failed' ? { failure: { code: 'declined' as const, message: str(body['errorMessage']) ?? 'The payment failed', ...(str(body['errorCode']) ? { providerCode: str(body['errorCode'])! } : {}) } } : {}),
    raw: body,
  };
}

const paymentId = (input: ResolvedAmountRequest, context: ConnectorContext) => {
  if (!input.id.startsWith('pay_')) throw context.fail(undefined, 'needs the transactionId of a paid or authorized payment', { code: 'invalid_request' });
  return input.id.slice(4);
};

const connector: Connector = {
  id: 'iyzico',
  name: 'iyzico',
  credentials: [
    { name: 'secretKey', description: 'Secret key', required: true, primary: true },
    { name: 'apiKey', description: 'API key, the public half of the pair', required: true, secret: false },
  ],
  capabilities: {
    checkout: 'redirect',
    countries: ['TR'],
    currencies: ['TRY', 'USD', 'EUR', 'GBP'],
    paymentMethods: ['card', 'visa', 'mastercard', 'amex', 'troy'],
    authorize: true, partialRefund: true, reportsRefunds: false,
    webhook: { verification: 'signature', registration: 'dashboard' },
  },
  requires: ['returnUrl', 'customer.firstName', 'customer.lastName', 'customer.email', 'customer.phone', 'billing.line1', 'billing.city', 'billing.country', 'providerOptions.iyzico.identityNumber'],
  checkCredentials: ({ apiKey = '', secretKey = '' }, environment) => {
    const sandbox = apiKey.startsWith('sandbox-') || secretKey.startsWith('sandbox-');
    return sandbox && environment === 'production' ? 'a sandbox key cannot be used in production' : undefined;
  },

  async create(request, context) {
    const { customer = {}, billing = {}, providerOptions } = request;
    const options = providerOptions?.iyzico ?? {};
    const price = toDecimal(request.amount, request.currency);
    const name = `${customer.firstName} ${customer.lastName}`;
    const address = compact({ address: billing.line1, zipCode: billing.postalCode, contactName: name, city: billing.city, country: billing.country });
    const itemType = options.itemType ?? 'VIRTUAL';
    const body = await call(context, `/payment/iyzipos/checkoutform/initialize/${request.capture ? 'auth' : 'preauth'}/ecom`, compact({
      locale: request.locale === 'tr' ? 'tr' : 'en', conversationId: request.reference, price, paidPrice: price, currency: request.currency,
      basketId: request.reference, paymentGroup: 'PRODUCT', callbackUrl: request.returnUrl, enabledInstallments: options.enabledInstallments,
      buyer: compact({
        id: customer.email, name: customer.firstName, surname: customer.lastName, identityNumber: options.identityNumber, email: customer.email, gsmNumber: customer.phone,
        registrationAddress: billing.line1, city: billing.city, country: billing.country, zipCode: billing.postalCode, ip: options.ip,
      }),
      billingAddress: address, shippingAddress: itemType === 'PHYSICAL' ? address : undefined,
      basketItems: [{ id: request.reference, price, name: request.description ?? request.reference, category1: options.category ?? 'General', itemType }],
    }), true);
    const token = str(body['token']);
    const url = str(body['paymentPageUrl']);
    if (!token || !url) throw context.fail(undefined, 'accepted the payment but returned no payment page', { code: 'ambiguous_outcome' });
    return { id: `cf_${token}`, status: 'requires_action', amount: request.amount, currency: request.currency, reference: request.reference, nextAction: { type: 'redirect', url }, raw: body };
  },

  async retrieve(id, context) {
    if (id.startsWith('pay_')) return toPayment(await call(context, '/payment/detail', { locale: 'en', paymentId: id.slice(4) }, false), id);
    const body = await call(context, '/payment/iyzipos/checkoutform/auth/ecom/detail', { locale: 'en', token: id.slice(3) }, false);
    if (body['signature'] !== undefined) {
      const expected = sign(context.credentials['secretKey']!, [body['paymentStatus'], body['paymentId'], body['currency'], body['basketId'], body['conversationId'], body['paidPrice'], body['price'], body['token']]);
      if (!sameSecret(str(body['signature']), expected)) throw context.fail(undefined, 'the signature on the answer does not match', { code: 'provider_error' });
    }
    return toPayment(body, id);
  },

  async capture(input, context) {
    const body = await call(context, '/payment/postauth', compact({ locale: 'en', conversationId: input.payment.reference, paymentId: paymentId(input, context), paidPrice: toDecimal(input.amount, input.currency), currency: input.currency }), true);
    return { id: input.payment.id, transactionId: input.id, status: 'succeeded', amount: input.amount, currency: input.currency, reference: input.payment.reference, raw: body };
  },
  async void(input, context) {
    const body = await call(context, '/payment/cancel', compact({ locale: 'en', conversationId: input.payment.reference, paymentId: paymentId(input, context) }), true);
    return { id: input.payment.id, transactionId: input.id, status: 'voided', amount: input.amount, currency: input.currency, reference: input.payment.reference, raw: body };
  },
  async refund(input, context) {
    const body = await call(context, '/v2/payment/refund', { locale: 'en', conversationId: input.idempotencyKey, paymentId: paymentId(input, context), price: toDecimal(input.amount, input.currency), currency: input.currency }, true);
    return { id: `${input.id}.${str(body['hostReference']) ?? input.idempotencyKey}`, status: 'succeeded', amount: input.amount, currency: input.currency, raw: body };
  },

  async verifyWebhook({ body, header }, context) {
    const event = parseWebhookJson(body);
    const secretKey = context.credentials['secretKey']!;
    const token = str(event['token']);
    const native = str(event['iyziPaymentId']) ?? str(event['paymentId']) ?? '';
    const parts = [str(event['iyziEventType']), native, ...(token ? [token] : []), str(event['paymentConversationId']), str(event['status'])];
    if (!sameSecret(header('x-iyz-signature-v3')?.toLowerCase(), hmacHex('sha256', secretKey, secretKey + parts.map((part) => part ?? '').join('')))) rejectWebhook();
    // Only what is signed: its own reference code is not, so one genuine webhook could be sent again under others.
    const id = eventId(native || token, event['iyziEventType'], event['paymentConversationId'], event['status']);
    if (!token && !native) return { id, raw: obj(event) };
    // The webhook carries no amount, so the payment itself is read before it is reported.
    return { id, payment: await connector.retrieve(token ? `cf_${token}` : `pay_${native}`, context), raw: event };
  },
};

export default connector;
