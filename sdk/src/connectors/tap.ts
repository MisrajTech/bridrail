// Adapted from @rawasi/payments (MIT) and @paykernel/gateway-tap (MIT); signature, status and idempotency
// rules checked against developers.tap.company.
import { fromDecimal, isKnownCurrency, toDecimal } from '../money.ts';
import type { Connector, ConnectorContext, Customer, PaymentMethod, PaymentStatus, ProviderPayment, ProviderRefund } from '../types.ts';
import { compact, eventId, hmacHex, obj, parseWebhookJson, rejectWebhook, sameSecret, splitPhone, str, upper, type Json } from '../util.ts';

export interface TapOptions {
  /** A Tap source id, for a method without a shared name, such as `src_eg.fawry`. */
  sourceId?: string;
  /** For platforms: the merchant to charge for. */
  merchantId?: string;
}

const API = 'https://api.tap.company/v2';

const SOURCES: Partial<Record<PaymentMethod, string>> = {
  card: 'src_card', visa: 'src_card', mastercard: 'src_card', amex: 'src_card', mada: 'src_sa.mada', knet: 'src_kw.knet',
};

const STATUS: Record<string, PaymentStatus> = {
  INITIATED: 'requires_action', IN_PROGRESS: 'processing', AUTHORIZED: 'authorized', CAPTURED: 'succeeded', REFUNDED: 'refunded',
  VOID: 'voided', CANCELLED: 'canceled', CANCELED: 'canceled', ABANDONED: 'expired', TIMEDOUT: 'expired',
  FAILED: 'failed', DECLINED: 'failed', RESTRICTED: 'failed',
};

const normal = (status: unknown) => upper(status)?.replaceAll(' ', '_') ?? '';

async function call(context: ConnectorContext, path: string, json?: Json, headers: Record<string, string> = {}) {
  const response = await context.http({
    url: API + path, mutation: json !== undefined, ...(json ? { json } : {}),
    headers: { authorization: `Bearer ${context.credentials['secretKey']}`, ...headers },
  });
  if (!response.ok) {
    const error = obj((response.body['errors'] as unknown[] | undefined)?.[0]);
    throw context.fail(response, str(error['description']) ?? 'request refused', { providerCode: str(error['code']) });
  }
  return response.body;
}

function toPayment(object: Json): ProviderPayment {
  const currency = upper(object['currency']);
  const status = STATUS[normal(object['status'])] ?? 'unknown';
  const id = str(object['id']) ?? '';
  const url = str(obj(object['transaction'])['url']);
  const reference = obj(object['reference']);
  const response = obj(object['response']);
  const agreement = obj(object['payment_agreement']);
  const card = obj(object['card']);
  const token = [str(obj(object['customer'])['id']), str(obj(agreement['contract'])['id']), str(agreement['id'])];
  return {
    id,
    transactionId: ['succeeded', 'authorized', 'refunded', 'voided'].includes(status) ? id : undefined,
    status,
    amount: fromDecimal(object['amount'], currency),
    currency,
    reference: str(reference['order']) ?? str(reference['transaction']),
    ...(status === 'requires_action' && url ? { nextAction: { type: 'redirect' as const, url } } : {}),
    ...(status === 'failed' ? { failure: { code: 'declined' as const, message: str(response['message']) ?? 'The payment failed', ...(str(response['code']) ? { providerCode: str(response['code'])! } : {}) } } : {}),
    ...(status === 'succeeded' && object['customer_initiated'] !== false && token.every(Boolean)
      ? { savedCard: compact({ token: token.join('~'), brand: upper(card['brand']), last4: str(card['last_four']) }) as { token: string } } : {}),
    raw: object,
  };
}

function toRefund(refund: Json): ProviderRefund {
  const currency = upper(refund['currency']);
  const status = normal(refund['status']);
  return {
    id: str(refund['id']) ?? '',
    status: status === 'REFUNDED' ? 'succeeded'
      : ['PENDING', 'IN_PROGRESS', 'INITIATED', 'ACCEPTED'].includes(status) ? 'pending'
        : ['FAILED', 'DECLINED', 'CANCELLED', 'CANCELED', 'RESTRICTED', 'TIMEDOUT'].includes(status) ? 'failed' : 'unknown',
    amount: fromDecimal(refund['amount'], currency), currency, paymentId: str(refund['charge_id']), raw: refund,
  };
}

function customer(input: Customer | undefined, id?: string) {
  const phone = splitPhone(input?.phone);
  return compact({
    id, first_name: input?.firstName, last_name: input?.lastName, email: input?.email,
    phone: phone && { country_code: Number(phone.countryCode), number: Number(phone.number) },
  });
}

/** Tap signs the fields that matter, with the amount written in the currency's own decimals. */
export function tapHashString(object: Json, secretKey: string): string {
  const currency = str(object['currency']) ?? '';
  const minor = isKnownCurrency(currency) ? fromDecimal(object['amount'], currency) : undefined;
  const amount = minor === undefined ? str(object['amount']) ?? '' : toDecimal(minor, currency);
  const reference = obj(object['reference']);
  const created = str(obj(object['transaction'])['created']) ?? str(object['created']) ?? '';
  return hmacHex('sha256', secretKey,
    `x_id${str(object['id']) ?? ''}x_amount${amount}x_currency${currency}x_gateway_reference${str(reference['gateway']) ?? ''}` +
    `x_payment_reference${str(reference['payment']) ?? ''}x_status${str(object['status']) ?? ''}x_created${created}`);
}

const pathOf = (id: string) => `/${id.startsWith('auth_') ? 'authorize' : 'charges'}/${encodeURIComponent(id)}`;

const connector: Connector = {
  id: 'tap',
  name: 'Tap Payments',
  credentials: [{ name: 'secretKey', description: 'Secret key, sk_test_… or sk_live_…. Also signs webhooks', required: true, primary: true }, { name: 'publicKey', description: 'Public key, pk_test_… or pk_live_…. Only for card fields in your page', secret: false }],
  capabilities: {
    checkout: 'redirect',
    countries: ['SA', 'AE', 'KW', 'BH', 'QA', 'OM', 'JO', 'EG'],
    currencies: ['SAR', 'AED', 'KWD', 'BHD', 'QAR', 'OMR', 'JOD', 'EGP', 'USD', 'EUR', 'GBP'],
    paymentMethods: ['card', 'visa', 'mastercard', 'amex', 'mada', 'knet'],
    offersOnly: ['card', 'mada', 'knet'],
    authorize: true, partialCapture: true, partialRefund: true, saveCard: true,
    idempotent: ['create', 'capture', 'refund', 'chargeSavedCard'],
    webhook: { verification: 'signature', registration: 'per_payment' },
  },
  cardFields: ({ publicKey }) => (publicKey ? { how: 'token', settings: { publicKey } } : undefined),
  requires: ['returnUrl', 'customer.firstName', 'customer.email|customer.phone'],
  checkCredentials: ({ secretKey = '', publicKey }, environment) =>
    publicKey && !publicKey.startsWith(environment === 'production' ? 'pk_live_' : 'pk_test_') ? `publicKey must be the ${environment === 'production' ? 'live' : 'test'} public key (pk_${environment === 'production' ? 'live' : 'test'}_…)`
      : secretKey.startsWith('pk_') ? 'that is a public key; use the secret key (sk_…)'
      : secretKey.startsWith('sk_live_') && environment !== 'production' ? 'a live key needs environment: "production"'
        : secretKey.startsWith('sk_test_') && environment === 'production' ? 'a test key cannot be used in production' : undefined,
  checkRequest: ({ customer: payer, saveCard }) =>
    payer?.phone && !splitPhone(payer.phone) ? 'needs customer.phone in international form, such as +96550000000'
      : saveCard && !payer?.phone ? 'needs customer.phone to save a card' : undefined,

  async create(request, context) {
    const options = request.providerOptions?.tap;
    const source = request.cardToken ?? options?.sourceId ?? (request.paymentMethod ? SOURCES[request.paymentMethod] : request.capture ? 'src_all' : 'src_card');
    return toPayment(await call(context, request.capture ? '/charges' : '/authorize', compact({
      amount: Number(toDecimal(request.amount, request.currency)), currency: request.currency,
      customer_initiated: true, threeDSecure: true, save_card: request.saveCard === true,
      description: request.description ?? request.reference,
      reference: { transaction: request.reference, order: request.reference, idempotent: request.idempotencyKey },
      customer: customer(request.customer),
      merchant: options?.merchantId && { id: options.merchantId },
      source: { id: source },
      redirect: { url: request.returnUrl },
      post: request.webhookUrl && { url: request.webhookUrl },
    }), request.locale === 'ar' ? { lang_code: 'ar' } : {}));
  },

  retrieve: async (id, context) => toPayment(await call(context, pathOf(id))),

  async capture({ id, amount, currency, payment, idempotencyKey }, context) {
    const authorized = obj(payment.raw);
    // The capture is a new charge. Its id is what refunds take, so it becomes the transaction id.
    return toPayment(await call(context, '/charges', compact({
      amount: Number(toDecimal(amount, currency)), currency, customer_initiated: true, threeDSecure: true, save_card: false,
      reference: { transaction: payment.reference, order: payment.reference, idempotent: idempotencyKey },
      customer: compact({ id: str(obj(authorized['customer'])['id']) }),
      source: { id },
      redirect: { url: str(obj(authorized['redirect'])['url']) },
    })));
  },

  void: async ({ id, idempotencyKey }, context) =>
    toPayment(await call(context, `/authorize/${encodeURIComponent(id)}/void`, { reference: { idempotent: idempotencyKey } })),

  async refund({ id, amount, currency, reason, idempotencyKey }, context) {
    return toRefund(await call(context, '/refunds', {
      charge_id: id, amount: Number(toDecimal(amount, currency)), currency, reason: reason ?? 'requested_by_customer',
      reference: { merchant: idempotencyKey, idempotent: idempotencyKey },
    }));
  },

  retrieveRefund: async (id, context) => toRefund(await call(context, `/refunds/${encodeURIComponent(id)}`)),

  async chargeSavedCard(request, context) {
    const [customerId = '', cardId = '', agreementId = ''] = request.token.split('~');
    const token = await call(context, '/tokens', { saved_card: { card_id: cardId, customer_id: customerId } });
    return toPayment(await call(context, '/charges', compact({
      amount: Number(toDecimal(request.amount, request.currency)), currency: request.currency,
      customer_initiated: false, threeDSecure: false, save_card: false,
      payment_agreement: { id: agreementId },
      description: request.description ?? request.reference,
      reference: { transaction: request.reference, order: request.reference, idempotent: request.idempotencyKey },
      customer: customer(request.customer, customerId),
      source: { id: str(token['id']) },
      redirect: { url: request.returnUrl },
    })));
  },

  async verifyWebhook({ body, header }, context) {
    const object = parseWebhookJson(body);
    if (!sameSecret(header('hashstring')?.toLowerCase(), tapHashString(object, context.credentials['secretKey']!))) rejectWebhook();
    const id = eventId(object['id'], object['status']);
    if (object['object'] === 'refund' || str(object['id'])?.startsWith('re_')) {
      const refund = await call(context, `/refunds/${encodeURIComponent(str(object['id'])!)}`);
      return { id, refund: toRefund(refund), raw: object };
    }
    // Tap signs the id, amount and status, but not your reference: that is read from Tap.
    if (/^(chg|auth)_/.test(str(object['id']) ?? '')) return { id, payment: await connector.retrieve(str(object['id'])!, context), raw: object };
    return { id, raw: object };
  },
};

export default connector;
