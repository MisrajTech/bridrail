// Checkout endpoints follow thawani-node (MIT); refund rules, status spellings and event names follow
// rs-thawani (MIT); the webhook signature is the one in Thawani's API reference.
import { PaymentError } from '../errors.ts';
import { minorInteger } from '../money.ts';
import type { Connector, ConnectorContext, PaymentStatus, ProviderPayment } from '../types.ts';
import { compact, hmacHex, obj, parseWebhookJson, rejectWebhook, sameSecret, str, upper, webhookSecret, type Json } from '../util.ts';

const STATUS: Record<string, PaymentStatus> = { unpaid: 'requires_action', paid: 'succeeded', cancelled: 'canceled', canceled: 'canceled' };
const DAY_MS = 24 * 60 * 60 * 1000;

const host = (context: ConnectorContext) => (context.environment === 'production' ? 'https://checkout.thawani.om' : 'https://uatcheckout.thawani.om');

async function call(context: ConnectorContext, path: string, json?: Json) {
  const response = await context.http({
    url: `${host(context)}/api/v1${path}`, mutation: json !== undefined, ...(json ? { json } : {}), headers: { 'thawani-api-key': context.credentials['secretKey']! },
  });
  if (!response.ok || response.body['success'] === false) {
    throw context.fail(response, str(response.body['description']) ?? 'request refused', { providerCode: str(response.body['code']), ...(response.ok ? { code: 'invalid_request' as const } : {}) });
  }
  return response.body['data'] as unknown;
}

function toPayment(session: Json, context: ConnectorContext): ProviderPayment {
  const status = STATUS[str(session['payment_status'])?.toLowerCase() ?? ''] ?? 'unknown';
  const id = str(session['session_id']) ?? '';
  return {
    id, transactionId: status === 'succeeded' ? id : undefined, status,
    amount: minorInteger(session['total_amount']), currency: upper(session['currency']) ?? 'OMR', reference: str(session['client_reference_id']),
    ...(status === 'requires_action' ? { nextAction: { type: 'redirect' as const, url: `${host(context)}/pay/${encodeURIComponent(id)}?key=${encodeURIComponent(context.credentials['publishableKey']!)}` } } : {}),
    raw: session,
  };
}

const connector: Connector = {
  id: 'thawani',
  name: 'Thawani Pay',
  credentials: [
    { name: 'secretKey', description: 'Secret key', required: true, primary: true },
    { name: 'publishableKey', description: 'Publishable key, placed in the checkout URL', required: true, secret: false },
    { name: 'webhookSecret', description: 'Webhook secret from the merchant portal' },
  ],
  capabilities: {
    checkout: 'redirect',
    countries: ['OM'],
    currencies: ['OMR'],
    paymentMethods: ['card', 'visa', 'mastercard', 'omannet'],
    reportsRefunds: false,
    webhook: { verification: 'signature', registration: 'dashboard' },
  },
  requires: ['returnUrl'],

  async create(request, context) {
    const session = obj(await call(context, '/checkout/session', {
      client_reference_id: request.reference, mode: 'payment',
      products: [{ name: (request.description ?? request.reference).slice(0, 40), quantity: 1, unit_amount: request.amount }],
      success_url: request.returnUrl, cancel_url: request.cancelUrl ?? request.returnUrl,
      metadata: { reference: request.reference },
    }));
    if (!str(session['session_id'])) throw context.fail(undefined, 'accepted the payment but returned no session', { code: 'ambiguous_outcome' });
    return toPayment({ payment_status: 'unpaid', ...session }, context);
  },

  retrieve: async (id, context) => toPayment(obj(await call(context, `/checkout/session/${encodeURIComponent(id)}`)), context),

  async findByReference(reference, context) {
    try {
      const session = obj(await call(context, `/checkout/reference/${encodeURIComponent(reference)}`));
      return str(session['session_id']) ? toPayment(session, context) : undefined;
    } catch (error) {
      if (error instanceof PaymentError && error.code === 'not_found') return undefined;
      throw error;
    }
  },

  // Only full refunds: on the day of the payment Thawani returns everything whatever amount is asked for.
  async refund({ amount, currency, reason, payment, idempotencyKey }, context) {
    const invoice = str(obj(payment.raw)['invoice']);
    const payments = invoice ? await call(context, `/payments?checkout_invoice=${encodeURIComponent(invoice)}`) : [];
    const paid = (Array.isArray(payments) ? (payments as Json[]) : []).find((entry) => str(entry['status'])?.toLowerCase() === 'successful');
    if (!paid) throw context.fail(undefined, 'shows no successful payment on this session', { code: 'not_found' });
    const refund = obj(await call(context, '/refunds', { payment_id: paid['payment_id'], reason: reason ?? 'Refund', amount, metadata: { key: idempotencyKey } }));
    const status = str(refund['status'])?.toLowerCase();
    return {
      id: str(refund['refund_id']) ?? '', amount: minorInteger(refund['amount']) ?? amount, currency, raw: refund,
      status: status === 'successful' ? 'succeeded' : status === 'failed' ? 'failed' : status?.startsWith('inproc') ? 'pending' : 'unknown',
    };
  },

  async retrieveRefund(id, context) {
    const refund = obj(await call(context, `/refunds/${encodeURIComponent(id)}`));
    const status = str(refund['status'])?.toLowerCase();
    return { id, status: status === 'successful' ? 'succeeded' : status === 'failed' ? 'failed' : status?.startsWith('inproc') ? 'pending' : 'unknown', amount: minorInteger(refund['amount']), currency: 'OMR', raw: refund };
  },

  async verifyWebhook({ body, header }, context) {
    const secret = webhookSecret(context.credentials['webhookSecret'], 'webhookSecret');
    const timestamp = header('thawani-timestamp') ?? '';
    if (!sameSecret(header('thawani-signature')?.toLowerCase(), hmacHex('sha256', secret, `${body}-${timestamp}`))) rejectWebhook();
    // Handled ids are remembered for a day by default, so anything older is refused instead.
    const age = context.now() - Number(timestamp) * 1000;
    if (!(age < DAY_MS && age > -5 * 60 * 1000)) rejectWebhook('The webhook timestamp is too old or in the future');
    const event = parseWebhookJson(body);
    const type = str(event['event_type']) ?? '';
    const data = obj(event['data']);
    const about = str(data['session_id']) ?? str(data['payment_id']);
    const id = about ? `${type}:${about}` : '';
    // `payment.*` events carry neither the session nor your reference; `checkout.completed` has both.
    if (!type.startsWith('checkout.')) return { id, raw: event };
    return { id, payment: toPayment(compact(data), context), raw: event };
  },
};

export default connector;
