// API facts from Paymob's own integration skill (MIT, PaymobAccept/Paymob-AI-Integration-Skill); inquiry,
// capture, void and refund paths follow @paykernel/core (MIT).
import { PaymentError } from '../errors.ts';
import { minorInteger } from '../money.ts';
import type { Connector, ConnectorContext, PaymentStatus, ProviderPayment } from '../types.ts';
import { compact, eventId, hmacHex, obj, parseWebhookJson, rejectWebhook, sameSecret, str, upper, webhookSecret, type Json } from '../util.ts';

const REGIONS: Record<string, { host: string; currency: string }> = {
  EG: { host: 'https://accept.paymob.com', currency: 'EGP' },
  SA: { host: 'https://ksa.paymob.com', currency: 'SAR' },
  AE: { host: 'https://uae.paymob.com', currency: 'AED' },
};
const ALPHA3: Record<string, string> = { EG: 'EGY', SA: 'SAU', AE: 'ARE', KW: 'KWT', BH: 'BHR', QA: 'QAT', OM: 'OMN', JO: 'JOR', IQ: 'IRQ', TR: 'TUR' };

const region = (context: ConnectorContext) => REGIONS[context.credentials['region']!]!;

async function call(context: ConnectorContext, path: string, options: { json?: Json; mutation?: boolean; token?: boolean } = {}) {
  const response = await context.http({
    url: region(context).host + path, mutation: options.mutation === true, ...(options.json ? { json: options.json } : {}),
    headers: options.token === false ? {} : { authorization: `Token ${context.credentials['secretKey']}` },
  });
  if (!response.ok) throw context.fail(response, str(response.body['detail']) ?? str(response.body['message']) ?? 'request refused');
  return response.body;
}

function statusOf(transaction: Json): PaymentStatus {
  if (transaction['pending'] === true) return 'processing';
  if (transaction['is_voided'] === true) return 'voided';
  if (transaction['is_refunded'] === true) {
    const refunded = minorInteger(transaction['refunded_amount_cents']);
    return refunded !== undefined && refunded > 0 && refunded < Number(transaction['amount_cents']) ? 'partially_refunded' : 'refunded';
  }
  if (transaction['success'] === true) return transaction['is_auth'] === true && transaction['is_captured'] !== true ? 'authorized' : 'succeeded';
  return transaction['success'] === false ? 'failed' : 'unknown';
}

function toPayment(transaction: Json, id?: string): ProviderPayment {
  const order = obj(transaction['order']);
  const reference = str(order['merchant_order_id']);
  const status = statusOf(transaction);
  const native = `txn_${str(transaction['id'])}`;
  const message = str(obj(transaction['data'])['message']);
  return {
    id: id ?? (reference ? `ref_${encodeURIComponent(reference)}` : native),
    transactionId: status === 'failed' ? undefined : native,
    status, amount: minorInteger(transaction['amount_cents']), currency: upper(transaction['currency']),
    amountRefunded: minorInteger(transaction['refunded_amount_cents']) || undefined, reference,
    ...(status === 'failed' ? { failure: { code: 'declined' as const, message: message ?? 'The payment failed' } } : {}),
    raw: transaction,
  };
}

/** The transaction for an order reference. Paymob only has one once the customer tries to pay. */
async function inquire(reference: string, context: ConnectorContext): Promise<Json | undefined> {
  const { legacyApiKey } = context.credentials;
  if (!legacyApiKey) throw context.fail(undefined, 'needs the legacyApiKey credential to look a payment up before its webhook arrives', { code: 'configuration_error' });
  const { token } = await call(context, '/api/auth/tokens', { json: { api_key: legacyApiKey }, token: false });
  try {
    return await call(context, '/api/ecommerce/orders/transaction_inquiry', { json: { auth_token: token, merchant_order_id: reference }, token: false });
  } catch (error) {
    if (error instanceof PaymentError && error.code === 'not_found') return undefined;
    throw error;
  }
}

// Paymob signs these fields, in this order, with nothing between them.
const SIGNED = [
  'amount_cents', 'created_at', 'currency', 'error_occured', 'has_parent_transaction', 'id', 'integration_id', 'is_3d_secure', 'is_auth', 'is_capture',
  'is_refunded', 'is_standalone_payment', 'is_voided', 'order.id', 'owner', 'pending', 'source_data.pan', 'source_data.sub_type', 'source_data.type', 'success',
];
export function paymobSignedText(transaction: Json): string {
  // Paymob does not document how null is written. Empty text is assumed; a wrong guess rejects the
  // webhook, it cannot accept a forged one.
  return SIGNED.map((path) => String(path.split('.').reduce<any>((value, key) => value?.[key], transaction) ?? '')).join('');
}

async function change(path: string, input: { id: string }, extra: Json, context: ConnectorContext) {
  if (!input.id.startsWith('txn_')) throw context.fail(undefined, 'needs the transactionId of a paid or authorized payment', { code: 'invalid_request' });
  const body = await call(context, `/api/acceptance/${path}`, { json: { transaction_id: input.id.slice(4), ...extra }, mutation: true });
  if (body['success'] !== true && body['pending'] !== true) {
    throw context.fail(undefined, str(obj(body['data'])['message']) ?? 'did not confirm the change', body['success'] === false ? { code: 'declined' } : { code: 'ambiguous_outcome' });
  }
  return body;
}

const connector: Connector = {
  id: 'paymob',
  name: 'Paymob',
  credentials: [
    { name: 'secretKey', description: 'Secret key for the Intention API', required: true, primary: true },
    { name: 'publicKey', description: 'Public key, placed in the checkout URL', required: true, secret: false },
    { name: 'integrationIds', description: 'Payment integration ids or names to offer, separated by commas', required: true, secret: false },
    { name: 'region', description: 'Region of the account', required: true, secret: false, values: Object.keys(REGIONS) },
    { name: 'webhookSecret', description: 'HMAC secret from Settings → API Keys' },
    { name: 'legacyApiKey', description: 'The older "API Key", needed to look a payment up before its webhook arrives' },
  ],
  capabilities: {
    checkout: 'redirect',
    countries: Object.keys(REGIONS),
    currencies: ['EGP', 'SAR', 'AED'],
    paymentMethods: ['card', 'visa', 'mastercard', 'mada', 'meeza', 'apple_pay', 'wallet'],
    partialCapture: true, partialRefund: true,
    webhook: { verification: 'signature', registration: 'per_payment' },
  },
  requires: ['customer.firstName', 'customer.lastName', 'customer.email', 'customer.phone'],
  checkRequest(request, credentials) {
    const { currency } = REGIONS[credentials['region']!]!;
    return request.currency === currency ? undefined : `takes ${currency} in this account's region`;
  },

  async create(request, context) {
    const { customer, billing } = request;
    const body = await call(context, '/v1/intention/', {
      mutation: true,
      json: compact({
        amount: request.amount, currency: request.currency,
        payment_methods: context.credentials['integrationIds']!.split(',').map((id) => id.trim()).filter(Boolean).map((id) => (/^\d+$/.test(id) ? Number(id) : id)),
        items: [{ name: (request.description ?? request.reference).slice(0, 50), amount: request.amount, quantity: 1 }],
        billing_data: compact({
          first_name: customer?.firstName, last_name: customer?.lastName, email: customer?.email, phone_number: customer?.phone,
          street: billing?.line1, city: billing?.city, state: billing?.state, country: billing?.country && (ALPHA3[billing.country] ?? billing.country),
        }),
        special_reference: request.reference, notification_url: request.webhookUrl, redirection_url: request.returnUrl,
      }),
    });
    const secret = str(body['client_secret']);
    if (!secret) throw context.fail(undefined, 'accepted the payment but returned no client secret', { code: 'ambiguous_outcome' });
    return {
      id: `ref_${encodeURIComponent(request.reference)}`, status: 'requires_action', amount: request.amount, currency: request.currency, reference: request.reference,
      nextAction: { type: 'redirect', url: `${region(context).host}/unifiedcheckout/?publicKey=${encodeURIComponent(context.credentials['publicKey']!)}&clientSecret=${encodeURIComponent(secret)}` },
      raw: body,
    };
  },

  async retrieve(id, context) {
    if (id.startsWith('txn_')) return toPayment(await call(context, `/api/acceptance/transactions/${encodeURIComponent(id.slice(4))}`));
    const reference = decodeURIComponent(id.slice(4));
    const transaction = await inquire(reference, context);
    return transaction ? toPayment(transaction, id) : { id, status: 'requires_action', reference, raw: undefined };
  },

  async findByReference(reference, context) {
    const transaction = await inquire(reference, context);
    return transaction && toPayment(transaction);
  },

  async capture(input, context) {
    const body = await change('capture', input, { amount_cents: input.amount }, context);
    return { id: input.payment.id, transactionId: `txn_${str(body['id'])}`, status: body['pending'] === true ? 'processing' : 'succeeded', amount: input.amount, currency: input.currency, reference: input.payment.reference, raw: body };
  },
  async void(input, context) {
    const body = await change('void_refund/void', input, {}, context);
    return { id: input.payment.id, transactionId: input.id, status: body['pending'] === true ? 'processing' : 'voided', amount: input.amount, currency: input.currency, reference: input.payment.reference, raw: body };
  },
  async refund(input, context) {
    const body = await change('void_refund/refund', input, { amount_cents: input.amount }, context);
    return { id: `txn_${str(body['id'])}`, status: body['pending'] === true ? 'pending' : 'succeeded', amount: input.amount, currency: input.currency, raw: body };
  },
  async retrieveRefund(id, context) {
    const body = await call(context, `/api/acceptance/transactions/${encodeURIComponent(id.slice(4))}`);
    const parent = str(body['parent_transaction']);
    return { id, paymentId: parent && `txn_${parent}`, status: body['pending'] === true ? 'pending' : body['success'] === true ? 'succeeded' : body['success'] === false ? 'failed' : 'unknown', amount: minorInteger(body['amount_cents']), currency: upper(body['currency']), raw: body };
  },

  async verifyWebhook({ body, query }, context) {
    const event = parseWebhookJson(body);
    const transaction = obj(event['obj']);
    const secret = webhookSecret(context.credentials['webhookSecret'], 'webhookSecret');
    if (!sameSecret(query.get('hmac')?.toLowerCase(), hmacHex('sha512', secret, paymobSignedText(transaction)))) rejectWebhook();
    const id = eventId(transaction['id'], statusOf(transaction));
    if (event['type'] !== 'TRANSACTION') return { id, raw: event };
    // Your reference is not among the signed fields, and the customer's return address carries the same
    // signature. So a customer could pay once and send this again for another order. Only the signed id is
    // believed; everything else is read from Paymob.
    const actual = await call(context, `/api/acceptance/transactions/${encodeURIComponent(str(transaction['id']) ?? '')}`);
    const parent = str(actual['parent_transaction']);
    if (actual['has_parent_transaction'] === true && actual['is_refund'] === true) {
      return {
        id, raw: event,
        refund: {
          id: `txn_${str(actual['id'])}`, ...(parent ? { paymentId: `txn_${parent}` } : {}),
          status: actual['pending'] === true ? 'pending' : actual['success'] === true ? 'succeeded' : 'failed',
          amount: minorInteger(actual['amount_cents']), currency: upper(actual['currency']), raw: actual,
        },
      };
    }
    const payment = toPayment(actual);
    if (actual['is_void'] === true && actual['success'] === true) payment.status = 'voided';
    return { id, payment, raw: event };
  },
};

export default connector;
