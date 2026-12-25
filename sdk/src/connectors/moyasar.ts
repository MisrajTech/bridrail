// API facts checked against docs.moyasar.com and moyasar-php (MIT). The confirm-before-believing webhook
// flow is adapted from @rawasi/payments (MIT).
import { minorInteger } from '../money.ts';
import type { Connector, ConnectorContext, PaymentStatus, ProviderPayment } from '../types.ts';
import { compact, obj, parseWebhookJson, rejectWebhook, sameSecret, str, uuidFrom, upper, webhookSecret, type Json } from '../util.ts';

const API = 'https://api.moyasar.com/v1';

const STATUS: Record<string, PaymentStatus> = {
  initiated: 'requires_action', on_hold: 'processing', authorized: 'authorized', paid: 'succeeded', captured: 'succeeded',
  refunded: 'refunded', voided: 'voided', failed: 'failed', canceled: 'canceled', expired: 'expired',
};

/** Moyasar's own form, as it is on npm. The hash is of that file: a changed one is not run by the browser. */
const FORM = { scriptUrl: 'https://cdn.jsdelivr.net/npm/moyasar-payment-form@2.3.4/dist/moyasar.umd.js', integrity: 'sha384-am4jLw3CDkrQn7mdoF9DwD9CfXqOUKIadNAFqgx9SwAYZcEzJVtGmDxijnp1uqYP' };

async function call(context: ConnectorContext, path: string, json?: Json, mutation = json !== undefined) {
  const response = await context.http({
    method: mutation || json ? 'POST' : 'GET', url: API + path, mutation, ...(json ? { json } : {}),
    headers: { authorization: `Basic ${Buffer.from(`${context.credentials['secretKey']}:`).toString('base64')}` },
  });
  if (!response.ok) {
    const { type, message } = response.body;
    throw context.fail(response, `${str(message) ?? 'request refused'}`, { providerCode: str(type) });
  }
  return response.body;
}

/** `inv_…` or `pay_…`, or nothing for an answer that names nothing. */
const idOf = (kind: 'inv' | 'pay', object: Json) => { const id = str(object['id']); return id ? `${kind}_${id}` : ''; };

function toPayment(payment: Json, invoice?: Json): ProviderPayment {
  const amount = minorInteger(payment['amount']);
  const captured = minorInteger(payment['captured']) || amount;
  const refunded = minorInteger(payment['refunded']) ?? 0;
  let status = STATUS[str(payment['status']) ?? ''] ?? 'unknown';
  // Moyasar says "refunded" after a partial refund too: the amounts tell them apart.
  if (status === 'refunded' && captured !== undefined && refunded < captured) status = 'partially_refunded';
  const source = obj(payment['source']);
  return {
    id: invoice ? idOf('inv', invoice) : idOf('pay', payment),
    transactionId: idOf('pay', payment) || undefined,
    status,
    amount: status === 'authorized' ? amount : captured,
    currency: upper(payment['currency']),
    amountRefunded: refunded || undefined,
    reference: str(obj(invoice?.['metadata'])['reference']) ?? str(obj(payment['metadata'])['reference']),
    ...(status === 'failed' ? { failure: { code: 'declined' as const, message: str(source['message']) ?? 'The payment failed', ...(str(source['response_code']) ? { providerCode: str(source['response_code'])! } : {}) } } : {}),
    raw: invoice ?? payment,
  };
}

function fromInvoice(invoice: Json): ProviderPayment {
  // An invoice can hold several attempts. One that took money outranks one that gave it back.
  const attempts = Array.isArray(invoice['payments']) ? (invoice['payments'] as Json[]) : [];
  const settled = ['paid', 'captured', 'authorized', 'refunded', 'voided'].map((status) => attempts.find((payment) => payment['status'] === status)).find(Boolean);
  if (settled) return toPayment(settled, invoice);
  const status = STATUS[str(invoice['status']) ?? ''] ?? 'unknown';
  const url = str(invoice['url']);
  return {
    // "paid" without a payment behind it cannot be refunded or checked, so it is not taken at its word.
    id: idOf('inv', invoice), status: status === 'succeeded' ? 'unknown' : status,
    amount: minorInteger(invoice['amount']), currency: upper(invoice['currency']),
    reference: str(obj(invoice['metadata'])['reference']),
    ...(status === 'requires_action' && url ? { nextAction: { type: 'redirect' as const, url } } : {}),
    raw: invoice,
  };
}

const connector: Connector = {
  id: 'moyasar',
  name: 'Moyasar',
  credentials: [
    { name: 'secretKey', description: 'Secret key, sk_test_… or sk_live_…', required: true, primary: true },
    { name: 'publishableKey', description: 'Publishable key, pk_test_… or pk_live_…. Only for the card form in your page', secret: false },
    { name: 'webhookSecret', description: 'The secret token set on the webhook in the dashboard' },
  ],
  capabilities: {
    checkout: 'redirect',
    countries: ['SA'],
    currencies: ['SAR', 'AED', 'KWD', 'BHD', 'QAR', 'OMR', 'USD', 'EUR', 'GBP'],
    paymentMethods: ['card', 'mada', 'visa', 'mastercard', 'amex', 'apple_pay', 'samsung_pay', 'stc_pay'],
    partialCapture: true,
    partialRefund: true,
    idempotent: ['chargeSavedCard'],
    webhook: { verification: 'shared_secret_and_confirmed', registration: 'dashboard' },
  },
  cardFields: ({ publishableKey }) => (publishableKey ? { how: 'widget', settings: { publishableKey }, wallets: ['apple_pay'] } : undefined),
  checkCredentials: ({ secretKey = '', publishableKey }, environment) =>
    publishableKey && !publishableKey.startsWith(environment === 'production' ? 'pk_live_' : 'pk_test_') ? `publishableKey must be the ${environment === 'production' ? 'live' : 'test'} publishable key (pk_${environment === 'production' ? 'live' : 'test'}_…)`
      : secretKey.startsWith('pk_') ? 'that is a publishable key; use the secret key (sk_…)'
      : secretKey.startsWith('sk_live_') && environment !== 'production' ? 'a live key needs environment: "production"'
        : secretKey.startsWith('sk_test_') && environment === 'production' ? 'a test key cannot be used in production' : undefined,

  async create(request, context) {
    const made = fromInvoice(await call(context, '/invoices', compact({
      amount: request.amount,
      currency: request.currency,
      description: request.description ?? request.reference,
      success_url: request.returnUrl,
      back_url: request.cancelUrl ?? request.returnUrl,
      metadata: { reference: request.reference },
    })));
    const { publishableKey } = context.credentials;
    if (request.cardForm !== 'here' || !publishableKey || made.status !== 'requires_action') return made;
    // Their form pays this very invoice, so the amount and the reference stay the ones written above, not the browser's.
    return { ...made, nextAction: {
      type: 'widget', form: 'moyasar', ...FORM, brands: request.paymentMethod === 'apple_pay' ? 'apple_pay' : 'mada visa mastercard',
      settings: { publishableKey, invoiceId: made.id.slice(4), amount: String(request.amount), currency: request.currency, description: request.description ?? request.reference, callbackUrl: request.returnUrl ?? '', methods: request.paymentMethod === 'apple_pay' ? 'applepay' : 'creditcard' },
    } };
  },

  async retrieve(id, context) {
    const native = encodeURIComponent(id.slice(4));
    return id.startsWith('inv_') ? fromInvoice(await call(context, `/invoices/${native}`)) : toPayment(await call(context, `/payments/${native}`));
  },

  async capture({ id, amount }, context) {
    return toPayment(await call(context, `/payments/${encodeURIComponent(id.slice(4))}/capture`, { amount }));
  },

  async void({ id }, context) {
    return toPayment(await call(context, `/payments/${encodeURIComponent(id.slice(4))}/void`, undefined, true));
  },

  async refund({ id, amount, currency, payment }, context) {
    const body = await call(context, `/payments/${encodeURIComponent(id.slice(4))}/refund`, { amount });
    const total = minorInteger(body['refunded']);
    if (body['status'] !== 'refunded' || total === undefined || total < (payment.amountRefunded ?? 0) + amount) {
      throw context.fail(undefined, 'accepted the refund but does not show it on the payment', { code: 'ambiguous_outcome' });
    }
    // Moyasar has no refund object: the payment itself carries the running total, and that total tells one refund of a
    // payment from the next.
    return { id: `${id}.${total}`, paymentId: id, status: 'succeeded', amount, currency, raw: body };
  },

  async chargeSavedCard(request, context) {
    return toPayment(await call(context, '/payments', compact({
      given_id: uuidFrom(request.idempotencyKey),
      amount: request.amount, currency: request.currency,
      description: request.description ?? request.reference,
      callback_url: request.returnUrl,
      source: { type: 'token', token: request.token },
      metadata: { reference: request.reference },
    })));
  },

  async verifyWebhook({ body }, context) {
    const event = parseWebhookJson(body);
    if (!sameSecret(str(event['secret_token']), webhookSecret(context.credentials['webhookSecret'], 'webhookSecret'))) rejectWebhook('The webhook secret token does not match');
    const { secret_token: _secret, ...raw } = event;
    const data = obj(event['data']);
    const id = str(event['id']) ?? '';
    if (event['type'] === 'webhook_verification') {
      const webhookId = str(data['webhook_id']);
      const code = str(data['verification_code']);
      if (webhookId && code) await call(context, `/webhooks/${encodeURIComponent(webhookId)}/verify`, { code });
      return { id, raw: { id, type: event['type'] } };
    }
    const paymentId = str(data['id']);
    if (!str(event['type'])?.startsWith('payment_') || !paymentId) return { id, raw };
    // The secret travels in the body, so it proves the sender but not the content. Ask Moyasar.
    const invoiceId = str(data['invoice_id']);
    return { id, payment: await connector.retrieve(invoiceId ? `inv_${invoiceId}` : `pay_${paymentId}`, context), raw };
  },
};

export default connector;
