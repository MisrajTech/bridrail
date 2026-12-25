// Fields, statuses, amounts and endpoints follow Tabby's API reference. The session request, the regional
// hosts and "a webhook is a notice: ask" follow @rawasi/payments (MIT). That one captures while looking a
// payment up; here only `capture` does.
import { fromDecimal, toDecimal } from '../money.ts';
import type { Connector, ConnectorContext, PaymentStatus, ProviderPayment } from '../types.ts';
import { compact, first, obj, parseWebhookJson, rejectWebhook, sameSecret, str, upper, webhookSecret, type Json } from '../util.ts';

const STATUS: Record<string, PaymentStatus> = { CREATED: 'requires_action', AUTHORIZED: 'authorized', CLOSED: 'succeeded', REJECTED: 'failed', EXPIRED: 'expired' };
const REGION: Record<string, { host: string; currency: string }> = { SA: { host: 'api.tabby.sa', currency: 'SAR' }, AE: { host: 'api.tabby.ai', currency: 'AED' }, KW: { host: 'api.tabby.ai', currency: 'KWD' } };
const REJECTED: Record<string, string> = { order_amount_too_high: 'the amount is above what Tabby allows this customer', order_amount_too_low: 'the amount is below Tabby\'s minimum', not_available: 'Tabby cannot approve this purchase' };

async function call(context: ConnectorContext, path: string, json?: Json): Promise<Json> {
  const response = await context.http({
    url: `https://${REGION[context.credentials['region']!]!.host}/api/v2${path}`, mutation: json !== undefined, ...(json ? { json } : {}), headers: { authorization: `Bearer ${context.credentials['secretKey']}` },
  });
  if (!response.ok) throw context.fail(response, str(response.body['error']) ?? 'request refused', { providerCode: str(response.body['errorType']) });
  return response.body;
}

function toPayment(payment: Json): ProviderPayment {
  const currency = upper(payment['currency']);
  const total = (field: string) => (Array.isArray(payment[field]) ? payment[field] as Json[] : []).reduce((sum, entry) => sum + (fromDecimal(entry['amount'], currency) ?? 0), 0);
  const [captured, refunded] = [total('captures'), total('refunds')];
  const id = str(payment['id']) ?? '';
  let status = STATUS[upper(payment['status']) ?? ''] ?? 'unknown';
  // Tabby closes a payment when it is captured, and also when it is given up without a capture.
  if (status === 'succeeded') status = captured === 0 ? 'voided' : refunded >= captured ? 'refunded' : refunded > 0 ? 'partially_refunded' : 'succeeded';
  return {
    id, status, currency, reference: str(obj(payment['order'])['reference_id']),
    transactionId: status === 'requires_action' || status === 'failed' || status === 'expired' ? undefined : id,
    amount: status === 'authorized' || captured === 0 ? fromDecimal(payment['amount'], currency) : captured,
    amountRefunded: refunded || undefined,
    ...(status === 'failed' ? { failure: { code: 'declined' as const, message: 'Tabby rejected the customer during checkout' } } : {}),
    raw: payment,
  };
}

const retrieve = async (id: string, context: ConnectorContext) => toPayment(await call(context, `/payments/${encodeURIComponent(id)}`));

const connector: Connector = {
  id: 'tabby',
  name: 'Tabby (pay in 4)',
  credentials: [
    { name: 'secretKey', description: 'Secret key, sk_test_… or sk_…', required: true, primary: true },
    { name: 'merchantCode', description: 'Merchant code from Tabby, one for each country', required: true, secret: false },
    { name: 'region', description: 'Where the store is', required: true, secret: false, values: Object.keys(REGION) },
    { name: 'webhookSecret', description: 'The header value you registered the webhook with' },
    { name: 'webhookHeader', description: 'The header it arrives in. Default X-Auth-Key', secret: false },
  ],
  capabilities: {
    checkout: 'redirect', countries: Object.keys(REGION), currencies: ['SAR', 'AED', 'KWD'], paymentMethods: ['tabby'], offersOnly: ['tabby'],
    authorize: true, needsCapture: true, partialRefund: true,
    webhook: { verification: 'shared_secret_and_confirmed', registration: 'dashboard' },
  },
  requires: ['returnUrl', 'items', 'customer.firstName', 'customer.email', 'customer.phone', 'customer.registeredAt', 'shipping.line1|billing.line1', 'shipping.city|billing.city', 'shipping.postalCode|billing.postalCode'],

  checkCredentials({ secretKey = '' }, environment) {
    if (environment === 'production' && secretKey.startsWith('sk_test_')) return 'this is a test key, which cannot be used in production';
    if (environment === 'sandbox' && /^sk_(?!test_)/.test(secretKey)) return 'this looks like a live key: use an sk_test_ key, or set the environment to production';
    return undefined;
  },
  checkRequest({ currency, items }, { region }) {
    if (currency !== REGION[region!]!.currency) return `takes ${REGION[region!]!.currency} in ${region}, not ${currency}`;
    return items!.every((item) => item.category) ? undefined : 'needs a category for every item';
  },

  async create(request, context) {
    const { amount, currency, reference, returnUrl, customer = {}, taxAmount = 0, shippingAmount = 0 } = request;
    const money = (minor: number) => toDecimal(minor, currency);
    const address = { ...request.billing, ...request.shipping };
    const session = await call(context, '/checkout', {
      payment: {
        amount: money(amount), currency, description: request.description ?? reference,
        buyer: { name: [customer.firstName, customer.lastName].filter(Boolean).join(' '), email: customer.email, phone: customer.phone },
        shipping_address: { city: address.city, address: address.line1, zip: address.postalCode },
        order: {
          reference_id: reference, tax_amount: money(taxAmount), shipping_amount: money(shippingAmount),
          items: request.items!.map((item) => compact({ title: item.name, quantity: item.quantity, unit_price: money(item.unitAmount), category: item.category, reference_id: item.reference, product_url: item.url, image_url: item.imageUrl })),
        },
        buyer_history: { registered_since: new Date(customer.registeredAt!).toISOString(), loyalty_level: customer.paidOrders ?? 0 },
        meta: { order_id: reference },
      },
      lang: request.locale === 'ar' ? 'ar' : 'en', merchant_code: context.credentials['merchantCode'],
      merchant_urls: { success: returnUrl, cancel: request.cancelUrl ?? returnUrl, failure: returnUrl },
    });
    const { available_products: available, products } = obj(session['configuration']);
    if (session['status'] === 'rejected') {
      const reason = str(obj(obj(products)['installments'])['rejection_reason']) ?? '';
      throw context.fail(undefined, `did not accept this order: ${REJECTED[reason] ?? 'no reason was given'}. Offer another way to pay`, { code: 'declined', providerCode: reason || undefined });
    }
    const page = str(obj(first(obj(available)['installments'] as Json[] | undefined))['web_url']);
    const id = str(obj(session['payment'])['id']);
    if (!id || !page) throw context.fail(undefined, 'accepted the order but returned no payment page', { code: 'ambiguous_outcome' });
    return { id, status: 'requires_action', amount, currency, reference, nextAction: { type: 'redirect', url: page }, raw: session };
  },

  retrieve,

  async capture({ id, amount, currency, idempotencyKey }, context) {
    return toPayment(await call(context, `/payments/${encodeURIComponent(id)}/captures`, { amount: toDecimal(amount, currency), reference_id: idempotencyKey }));
  },

  void: async ({ id }, context) => toPayment(await call(context, `/payments/${encodeURIComponent(id)}/close`, {})),

  async refund({ id, amount, currency, reason, idempotencyKey }, context) {
    const raw = await call(context, `/payments/${encodeURIComponent(id)}/refunds`, compact({ amount: toDecimal(amount, currency), reference_id: idempotencyKey, reason }));
    const made = (Array.isArray(raw['refunds']) ? raw['refunds'] as Json[] : []).find((entry) => entry['reference_id'] === idempotencyKey);
    // The answer is the whole payment. Without our refund in it, nothing says that it was made.
    if (!made) throw context.fail(undefined, 'accepted the refund but does not show it', { code: 'ambiguous_outcome' });
    return { id: `${id}.${str(made['id']) ?? idempotencyKey}`, status: 'succeeded', amount, currency, raw };
  },

  async retrieveRefund(id, context) {
    const [paymentId = '', refundId] = id.split('.');
    const { raw, currency } = await retrieve(paymentId, context);
    const entry = ((obj(raw)['refunds'] ?? []) as Json[]).find((refund) => str(refund['id']) === refundId);
    if (!entry) throw context.fail(undefined, 'knows no such refund', { code: 'not_found' });
    return { id, paymentId, status: 'succeeded', amount: fromDecimal(entry['amount'], currency), currency, raw: entry };
  },

  async verifyWebhook({ body, header }, context) {
    const { webhookSecret: secret, webhookHeader = 'x-auth-key' } = context.credentials;
    if (!sameSecret(header(webhookHeader), webhookSecret(secret, 'webhookSecret'))) rejectWebhook('The webhook secret does not match');
    const event = parseWebhookJson(body);
    const count = (field: string) => (Array.isArray(event[field]) ? event[field].length : 0);
    const id = str(event['id']) ?? rejectWebhook('The webhook names no payment');
    return { id: `${id}:${str(event['status'])}:${count('captures')}:${count('refunds')}`, payment: await retrieve(id, context), raw: event };
  },
};

export default connector;
