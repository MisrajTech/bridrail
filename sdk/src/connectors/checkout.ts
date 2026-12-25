// Endpoints and base-URL rules follow Checkout.com's own checkout-sdk-node (MIT); statuses, idempotency
// header and webhook signature follow Juspay's connector-service (Apache-2.0).
import { minorInteger } from '../money.ts';
import type { Connector, ConnectorContext, PaymentStatus, ProviderPayment, ProviderRefund, ResolvedAmountRequest } from '../types.ts';
import { compact, hmacHex, obj, parseWebhookJson, rejectWebhook, sameSecret, splitPhone, str, upper, webhookSecret, type Json } from '../util.ts';

const STATUS: Record<string, PaymentStatus> = {
  pending: 'processing', authorized: 'authorized', captured: 'succeeded', 'partially captured': 'succeeded', 'partially refunded': 'partially_refunded',
  refunded: 'refunded', voided: 'voided', 'partially voided': 'authorized', declined: 'failed', canceled: 'canceled', expired: 'expired',
};
/** Keys from the older ABC platform are UUIDs: they go without `Bearer` and without an account subdomain. */
const ABC_KEY = /^sk_(test_)?\w{8}-\w{4}-\w{4}-\w{4}-\w{12}$/;
const THREE_DECIMALS = ['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND'];

async function call(context: ConnectorContext, path: string, json?: Json, idempotencyKey?: string) {
  const { secretKey = '', subdomain } = context.credentials;
  const host = `${subdomain ? `${subdomain}.` : ''}api.${context.environment === 'production' ? '' : 'sandbox.'}checkout.com`;
  const response = await context.http({
    url: `https://${host}${path}`, mutation: json !== undefined, ...(json ? { json } : {}),
    headers: { authorization: ABC_KEY.test(secretKey) ? secretKey : `Bearer ${secretKey}`, ...(idempotencyKey ? { 'cko-idempotency-key': idempotencyKey } : {}) },
  });
  if (!response.ok) {
    const codes = Array.isArray(response.body['error_codes']) ? response.body['error_codes'].join(', ') : undefined;
    // 409 means the same idempotency key is being processed right now.
    throw context.fail(response, codes ?? str(response.body['error_type']) ?? 'request refused', { providerCode: codes, ...(response.status === 409 ? { code: 'ambiguous_outcome' } : {}) });
  }
  return response.body;
}

function toPayment(payment: Json, id = str(payment['id']) ?? ''): ProviderPayment {
  // Pending with an address: the customer still has to pass 3-D Secure there.
  const url = str(obj(obj(payment['_links'])['redirect'])['href']);
  const known = STATUS[str(payment['status'])?.toLowerCase() ?? ''] ?? 'unknown';
  const status = known === 'processing' && url ? 'requires_action' : known;
  const balances = obj(payment['balances']);
  const captured = minorInteger(balances['total_captured']);
  const code = str(payment['response_code']) ?? str(obj((payment['actions'] as unknown[] | undefined)?.[0])['response_code']);
  return {
    id, transactionId: status === 'failed' ? undefined : str(payment['id']), status,
    amount: status !== 'authorized' && captured ? captured : minorInteger(payment['amount']), currency: upper(payment['currency']),
    amountRefunded: minorInteger(balances['total_refunded']) || undefined, reference: str(payment['reference']),
    ...(status === 'requires_action' ? { nextAction: { type: 'redirect' as const, url: url! } } : {}),
    ...(status === 'failed' ? { failure: { code: 'declined' as const, message: str(payment['response_summary']) ?? 'The payment was declined', ...(code ? { providerCode: code } : {}) } } : {}),
    raw: payment,
  };
}

/** Capture, void and refund are accepted now and finished later: a webhook brings the result. */
async function act(action: 'captures' | 'voids' | 'refunds', input: ResolvedAmountRequest, context: ConnectorContext) {
  return call(context, `/payments/${encodeURIComponent(input.id)}/${action}`,
    compact({ reference: input.payment.reference, amount: action === 'voids' ? undefined : input.amount }), input.idempotencyKey);
}

const accepted = (input: ResolvedAmountRequest, raw: Json): ProviderPayment =>
  ({ id: input.payment.id, transactionId: input.id, status: 'processing', amount: input.amount, currency: input.currency, reference: input.payment.reference, raw });

const connector: Connector = {
  id: 'checkout',
  name: 'Checkout.com',
  credentials: [
    { name: 'secretKey', description: 'Secret key, sk_sbox_… or sk_…', required: true, primary: true },
    { name: 'subdomain', description: 'Your API subdomain: usually the client id without cli_', secret: false },
    { name: 'processingChannelId', description: 'Processing channel, pc_…', secret: false },
    { name: 'publicKey', description: 'Public key, pk_sbox_… or pk_…, with payment-sessions:pay and vault-tokenization. Only for card fields in your page', secret: false },
    { name: 'webhookSecret', description: 'Signature key of the webhook' },
  ],
  capabilities: {
    checkout: 'redirect',
    countries: ['AE', 'SA', 'KW', 'BH', 'QA', 'OM', 'JO', 'EG'],
    currencies: ['AED', 'SAR', 'KWD', 'BHD', 'QAR', 'OMR', 'JOD', 'EGP', 'IQD', 'TND', 'MAD', 'TRY', 'USD', 'EUR', 'GBP'],
    paymentMethods: ['card', 'visa', 'mastercard', 'amex', 'mada', 'knet', 'benefit', 'apple_pay', 'google_pay', 'stc_pay'],
    authorize: true, partialCapture: true, partialRefund: true,
    idempotent: ['capture', 'void', 'refund'],
    webhook: { verification: 'signature', registration: 'dashboard' },
  },
  requires: ['returnUrl', 'billing.country'],
  // The fields need the address of the account as well.
  cardFields: ({ publicKey, subdomain, processingChannelId }, environment) => (publicKey && subdomain
    ? { how: 'token', settings: { publicKey, baseURLPrefix: subdomain, environment, ...(processingChannelId ? { processingChannelId } : {}) }, wallets: ['apple_pay'] } : undefined),
  checkCredentials: ({ secretKey = '', subdomain, publicKey }, environment) => {
    if (publicKey && !(environment === 'production' ? /^pk_(?!sbox_|test_)/ : /^pk_(sbox|test)_/).test(publicKey)) return `publicKey must be the ${environment === 'production' ? 'live' : 'sandbox'} public key (pk_…)`;
    const sandboxKey = /^sk_(sbox|test)_/.test(secretKey);
    if (sandboxKey && environment === 'production') return 'a sandbox key cannot be used in production';
    if (!sandboxKey && environment === 'sandbox') return 'a live key needs environment: "production"';
    if (subdomain && !/^(?:pl-)?[a-z0-9]+$/.test(subdomain)) return 'subdomain must be only the prefix, such as "vkuhvk4v"';
    return !subdomain && !ABC_KEY.test(secretKey) ? 'needs the subdomain credential' : undefined;
  },
  checkRequest(request) {
    return THREE_DECIMALS.includes(request.currency) && request.amount % 10 !== 0 ? `needs ${request.currency} amounts whose last digit is 0` : undefined;
  },

  async create(request, context) {
    const { customer, billing, cardToken } = request;
    const phone = splitPhone(customer?.phone);
    const address = compact({ address_line1: billing?.line1, city: billing?.city, state: billing?.state, zip: billing?.postalCode, country: billing?.country });
    const number = phone && { country_code: `+${phone.countryCode}`, number: phone.number };
    const common = {
      amount: request.amount, currency: request.currency, reference: request.reference, description: request.description,
      capture: request.capture, '3ds': { enabled: true }, processing_channel_id: context.credentials['processingChannelId'],
      customer: compact({ email: customer?.email, name: [customer?.firstName, customer?.lastName].filter(Boolean).join(' ') || undefined }),
      success_url: request.returnUrl, failure_url: request.returnUrl,
    };
    // The card was typed in their fields: this is the payment itself, and it often goes on to 3-D Secure.
    if (cardToken) return toPayment(await call(context, '/payments', compact({ ...common, source: compact({ type: 'token', token: cardToken, billing_address: address, phone: number }) }), request.idempotencyKey));
    const body = await call(context, '/hosted-payments', compact({
      ...common, billing: { address, ...(number ? { phone: number } : {}) }, cancel_url: request.cancelUrl ?? request.returnUrl,
      locale: request.locale === 'ar' ? 'ar' : 'en-GB',
    }));
    const id = str(body['id']);
    const url = str(obj(obj(body['_links'])['redirect'])['href']);
    if (!id || !url) throw context.fail(undefined, 'accepted the payment but returned no payment page', { code: 'ambiguous_outcome' });
    return { id, status: 'requires_action', amount: request.amount, currency: request.currency, reference: request.reference, nextAction: { type: 'redirect', url }, raw: body };
  },

  async retrieve(id, context) {
    if (!id.startsWith('hpp_')) return toPayment(await call(context, `/payments/${encodeURIComponent(id)}`));
    const page = await call(context, `/hosted-payments/${encodeURIComponent(id)}`);
    const paymentId = str(page['payment_id']);
    if (page['status'] === 'Payment Received' && paymentId?.startsWith('pay_')) return toPayment(await call(context, `/payments/${encodeURIComponent(paymentId)}`), id);
    return {
      id, status: page['status'] === 'Payment Pending' ? 'requires_action' : page['status'] === 'Expired' ? 'expired' : 'unknown',
      amount: minorInteger(page['amount']), currency: upper(page['currency']), reference: str(page['reference']), raw: page,
    };
  },

  capture: async (input, context) => accepted(input, await act('captures', input, context)),
  void: async (input, context) => accepted(input, await act('voids', input, context)),
  async refund(input, context): Promise<ProviderRefund> {
    const body = await act('refunds', input, context);
    return { id: `${input.id}.${str(body['action_id'])}`, status: 'pending', amount: input.amount, currency: input.currency, raw: body };
  },
  async retrieveRefund(id, context) {
    const [paymentId = '', actionId] = id.split('.');
    const { data } = await call(context, `/payments/${encodeURIComponent(paymentId)}/actions`);
    const action = (Array.isArray(data) ? (data as Json[]) : []).find((entry) => entry['id'] === actionId);
    if (!action) return { id, paymentId, status: 'pending', raw: data };
    return { id, paymentId, status: action['approved'] === true ? 'succeeded' : action['approved'] === false ? 'failed' : 'pending', amount: minorInteger(action['amount']), raw: action };
  },

  async verifyWebhook({ body, header }, context) {
    const secret = webhookSecret(context.credentials['webhookSecret'], 'webhookSecret');
    if (!sameSecret(header('cko-signature')?.toLowerCase(), hmacHex('sha256', secret, body))) rejectWebhook();
    const event = parseWebhookJson(body);
    const data = obj(event['data']);
    const id = str(event['id']) ?? '';
    const type = str(event['type']) ?? '';
    const paymentId = str(data['id']) ?? '';
    const refund = ({ payment_refunded: 'succeeded', payment_refund_pending: 'pending', payment_refund_declined: 'failed' } as const)[type];
    if (refund) {
      return { id, raw: event, refund: { id: `${paymentId}.${str(data['action_id'])}`, paymentId, status: refund, amount: minorInteger(data['amount']), currency: upper(data['currency']), raw: data } };
    }
    const status = ({
      payment_approved: 'authorized', payment_captured: 'succeeded', payment_declined: 'failed', payment_voided: 'voided',
      payment_pending: 'processing', payment_capture_pending: 'processing', payment_expired: 'expired', payment_canceled: 'canceled',
    } as const)[type];
    if (!status) return { id, raw: event };
    // The event names the payment, not the hosted page: match it to your order by `reference`.
    return { id, raw: event, payment: { ...toPayment(data), status, ...(status === 'failed' ? {} : { transactionId: paymentId }) } };
  },
};

export default connector;
