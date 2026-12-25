// Adapted from @rawasi/payments (MIT): signature, hosts and transaction status codes.
import { createHash, randomBytes } from 'node:crypto';
import { minorInteger } from '../money.ts';
import type { Connector, ConnectorContext, PaymentStatus, ProviderPayment } from '../types.ts';
import { compact, eventId, obj, parseWebhookJson, rejectWebhook, sameSecret, str, upper, type Json } from '../util.ts';

const HOSTS = {
  sandbox: { page: 'https://sbcheckout.payfort.com/FortAPI/paymentPage', api: 'https://sbpaymentservices.payfort.com/FortAPI/paymentApi' },
  production: { page: 'https://checkout.payfort.com/FortAPI/paymentPage', api: 'https://paymentservices.payfort.com/FortAPI/paymentApi' },
};
const OPTIONS: Record<string, string> = { mada: 'MADA', visa: 'VISA', mastercard: 'MASTERCARD', amex: 'AMEX', knet: 'KNET' };

const STATUS: Record<string, PaymentStatus> = {
  '14': 'succeeded', '04': 'succeeded', '06': 'refunded', '02': 'authorized', '08': 'voided',
  '19': 'processing', '20': 'processing', '40': 'processing', '15': 'unknown', '13': 'failed', '03': 'failed', '00': 'failed',
};

/** The phrase, every parameter as `name=value` sorted by name with nothing between, and the phrase again. */
export function apsSignature(params: Json, phrase: string, algorithm = 'sha256'): string {
  const text = Object.keys(params).filter((name) => name !== 'signature' && params[name] !== null && params[name] !== undefined).sort()
    .map((name) => `${name}=${typeof params[name] === 'object' ? JSON.stringify(params[name]) : String(params[name])}`).join('');
  return createHash(algorithm).update(phrase + text + phrase, 'utf8').digest('hex');
}

const algorithm = (context: ConnectorContext) => context.credentials['shaType'] ?? 'sha256';

async function call(context: ConnectorContext, params: Json, mutation: boolean) {
  const { accessCode, merchantIdentifier, requestPhrase = '' } = context.credentials;
  const json: Json = { ...params, access_code: accessCode, merchant_identifier: merchantIdentifier, language: 'en' };
  json['signature'] = apsSignature(json, requestPhrase, algorithm(context));
  const response = await context.http({ url: HOSTS[context.environment].api, json, mutation });
  if (!response.ok) throw context.fail(response, str(response.body['response_message']) ?? 'request refused', { providerCode: str(response.body['response_code']) });
  return response.body;
}

// APS reports no currency when asked for a status, and needs a new merchant reference for every attempt.
// Ids therefore read `SAR.order-1-1a2b3c4d`.
const parse = (id: string) => ({ currency: id.slice(0, 3), merchantReference: id.slice(4) });
const referenceOf = (merchantReference: string) => merchantReference.replace(/-[0-9a-f]{8}$/, '');

function failure(status: PaymentStatus, body: Json): Partial<ProviderPayment> {
  return status === 'failed' ? { failure: compact({ code: 'declined' as const, message: str(body['response_message']) ?? 'The payment failed', providerCode: str(body['response_code']) }) as { code: 'declined'; message: string } } : {};
}

const connector: Connector = {
  id: 'aps',
  name: 'Amazon Payment Services (PayFort)',
  credentials: [
    { name: 'requestPhrase', description: 'SHA request phrase', required: true, primary: true },
    { name: 'responsePhrase', description: 'SHA response phrase. Verifies webhooks', required: true },
    { name: 'accessCode', description: 'Access code. Part of the form the browser posts, so not a secret', required: true, secret: false },
    { name: 'merchantIdentifier', description: 'Merchant identifier', required: true, secret: false },
    { name: 'shaType', description: 'SHA type in the security settings; sha256 when left out', secret: false, values: ['sha256', 'sha512'] },
  ],
  capabilities: {
    checkout: 'form',
    countries: ['AE', 'SA', 'EG', 'JO', 'KW', 'QA', 'OM', 'BH'],
    currencies: ['AED', 'SAR', 'EGP', 'JOD', 'KWD', 'QAR', 'OMR', 'BHD', 'USD', 'EUR', 'GBP'],
    paymentMethods: ['card', 'visa', 'mastercard', 'amex', 'mada', 'knet', 'apple_pay', 'stc_pay'],
    offersOnly: ['visa', 'mastercard', 'amex', 'mada', 'knet'],
    partialRefund: true,
    webhook: { verification: 'signature', registration: 'dashboard' },
  },
  requires: ['returnUrl', 'customer.email'],
  checkRequest: (request) => (!/^[A-Za-z0-9_.-]{1,31}$/.test(request.reference) ? 'takes references of at most 31 letters, digits, dots, dashes and underscores' : undefined),

  /** Signs a form for the customer's browser. Nothing is sent, so this cannot be ambiguous. */
  async create(request, context) {
    const merchantReference = `${request.reference}-${randomBytes(4).toString('hex')}`;
    const fields = compact({
      command: 'PURCHASE', access_code: context.credentials['accessCode']!, merchant_identifier: context.credentials['merchantIdentifier']!,
      merchant_reference: merchantReference, amount: String(request.amount), currency: request.currency, language: request.locale === 'ar' ? 'ar' : 'en',
      customer_email: request.customer?.email, return_url: request.returnUrl, order_description: request.description?.slice(0, 150),
      payment_option: request.paymentMethod && OPTIONS[request.paymentMethod],
    }) as Record<string, string>;
    fields['signature'] = apsSignature(fields, context.credentials['requestPhrase']!, algorithm(context));
    return {
      id: `${request.currency}.${merchantReference}`, status: 'requires_action', amount: request.amount, currency: request.currency, reference: request.reference,
      nextAction: { type: 'form', url: HOSTS[context.environment].page, fields }, raw: undefined,
    };
  },

  async retrieve(id, context) {
    const { currency, merchantReference } = parse(id);
    const body = await call(context, { query_command: 'CHECK_STATUS', merchant_reference: merchantReference }, false);
    const base = { id, currency, reference: referenceOf(merchantReference), raw: body };
    // 12 means the question was answered. Anything else: APS has no such transaction, so nobody has paid yet.
    if (str(body['status']) !== '12') return { ...base, status: 'requires_action' };
    let status = STATUS[str(body['transaction_status']) ?? ''] ?? 'unknown';
    const captured = minorInteger(body['captured_amount']);
    const refunded = minorInteger(body['refunded_amount']);
    if (status === 'refunded' && refunded !== undefined && captured !== undefined && refunded < captured) status = 'partially_refunded';
    return {
      ...base, status, amount: captured || minorInteger(body['authorized_amount']) || undefined, amountRefunded: refunded || undefined,
      transactionId: ['succeeded', 'refunded', 'partially_refunded', 'authorized'].includes(status) ? id : undefined, ...failure(status, body),
    };
  },

  async refund({ id, amount, currency, reason, idempotencyKey }, context) {
    const { merchantReference } = parse(id);
    const maintenance = idempotencyKey.replace(/[^A-Za-z0-9_.-]/g, '-').slice(0, 200);
    const body = await call(context, compact({
      command: 'REFUND', merchant_reference: merchantReference, amount: String(amount), currency, maintenance_reference: maintenance, order_description: reason?.replace(/[^\w .,/-]/g, ' ').slice(0, 150),
    }), true);
    const status = str(body['status']);
    if (status !== '06' && status !== '19') {
      throw context.fail(undefined, str(body['response_message']) ?? 'did not confirm the refund', status ? { code: 'declined', providerCode: str(body['response_code']) } : { code: 'ambiguous_outcome' });
    }
    return { id: maintenance, status: status === '06' ? 'succeeded' : 'pending', amount, currency, raw: body };
  },

  async verifyWebhook({ body }, context) {
    const feedback = parseWebhookJson(body);
    if (!sameSecret(str(feedback['signature'])?.toLowerCase(), apsSignature(feedback, context.credentials['responsePhrase']!, algorithm(context)))) rejectWebhook();
    const merchantReference = str(feedback['merchant_reference']) ?? '';
    const code = str(feedback['status']) ?? '';
    const currency = upper(feedback['currency']) ?? '';
    const id = `${currency}.${merchantReference}`;
    const event = { id: eventId(feedback['command'], str(feedback['fort_id']) ?? merchantReference, code, feedback['maintenance_reference']), raw: feedback };
    const amount = minorInteger(feedback['amount']);
    if (feedback['command'] === 'REFUND') {
      const status = code === '06' ? 'succeeded' as const : code === '19' ? 'pending' as const : 'failed' as const;
      return { ...event, refund: { id: str(feedback['maintenance_reference']) ?? str(feedback['fort_id']) ?? '', paymentId: id, status, amount, currency, raw: feedback } };
    }
    if (feedback['command'] !== 'PURCHASE') return event;
    const status = STATUS[code] ?? 'unknown';
    return { ...event, payment: { id, transactionId: status === 'succeeded' ? id : undefined, status, amount, currency, reference: referenceOf(merchantReference), ...failure(status, obj(feedback)), raw: feedback } };
  },
};

export default connector;
