// Requests, statuses and the notification token follow @rawasi/payments (MIT) and the tamara connector in
// Juspay's connector-service (Apache-2.0), checked against Tamara's API reference.
import { fromDecimal, toDecimal } from '../money.ts';
import type { Connector, ConnectorContext, PaymentStatus, ProviderPayment } from '../types.ts';
import { compact, hmacBase64, obj, parseWebhookJson, rejectWebhook, sameSecret, str, upper, webhookSecret, type Json } from '../util.ts';

const STATUS: Record<string, PaymentStatus> = {
  new: 'requires_action',
  // Approved: the customer has agreed. Authorised: you have told Tamara you know. Neither has taken money.
  approved: 'authorized', authorised: 'authorized',
  partially_captured: 'succeeded', fully_captured: 'succeeded', partially_refunded: 'partially_refunded', fully_refunded: 'refunded',
  canceled: 'voided', declined: 'failed', expired: 'expired',
};
const CURRENCY: Record<string, string> = { SA: 'SAR', AE: 'AED', KW: 'KWD', BH: 'BHD', OM: 'OMR' };

async function call(context: ConnectorContext, path: string, json?: Json): Promise<Json> {
  const response = await context.http({
    url: `https://api${context.environment === 'production' ? '' : '-sandbox'}.tamara.co${path}`, mutation: json !== undefined, ...(json ? { json } : {}), headers: { authorization: `Bearer ${context.credentials['apiToken']}` },
  });
  if (!response.ok) throw context.fail(response, str(response.body['message']) ?? 'request refused', { providerCode: str(obj((response.body['errors'] as Json[] | undefined)?.[0])['error_code']) });
  return response.body;
}

function toPayment(order: Json): ProviderPayment {
  const currency = upper(obj(order['total_amount'])['currency']);
  const money = (field: string) => fromDecimal(obj(order[field])['amount'], currency) ?? 0;
  const captured = money('captured_amount');
  const id = str(order['order_id']) ?? '';
  let status = STATUS[str(order['status'])?.toLowerCase() ?? ''] ?? 'unknown';
  // What was not captured can be canceled after a partial capture. The captured part is still paid.
  if (status === 'voided' && captured > 0) status = 'succeeded';
  return {
    id, status, currency, reference: str(order['order_reference_id']),
    transactionId: ['authorized', 'succeeded', 'partially_refunded', 'refunded'].includes(status) ? id : undefined,
    amount: captured || (order['status'] === 'partially_captured' ? undefined : fromDecimal(obj(order['total_amount'])['amount'], currency)), amountRefunded: money('refunded_amount') || undefined,
    ...(status === 'failed' ? { failure: { code: 'declined' as const, message: 'Tamara declined the customer' } } : {}),
    raw: order,
  };
}

const retrieve = async (id: string, context: ConnectorContext) => toPayment(await call(context, `/orders/${encodeURIComponent(id)}`));
/** 31-12-2026, as Tamara writes dates. */
const day = (iso: string) => new Date(iso).toISOString().slice(0, 10).split('-').reverse().join('-');

/** An HS256 token made with your notification token. It proves the sender, and says nothing about the content. */
function isGenuine(token: string, secret: string, now: number): boolean {
  const [head = '', claims = '', signature] = token.split('.');
  if (!sameSecret(signature, Buffer.from(hmacBase64('sha256', secret, `${head}.${claims}`), 'base64').toString('base64url'))) return false;
  const read = (part: string) => parseWebhookJson(Buffer.from(part, 'base64url').toString('utf8'));
  const expires: unknown = read(claims)['exp'];
  return read(head)['alg'] === 'HS256' && (typeof expires !== 'number' || expires * 1000 > now);
}

const connector: Connector = {
  id: 'tamara',
  name: 'Tamara',
  credentials: [
    { name: 'apiToken', description: 'API token from the partners portal', required: true, primary: true },
    { name: 'notificationToken', description: 'Notification token, which signs webhooks' },
  ],
  capabilities: {
    checkout: 'redirect', countries: Object.keys(CURRENCY), currencies: Object.values(CURRENCY), paymentMethods: ['tamara'], offersOnly: ['tamara'],
    authorize: true, needsCapture: true, partialRefund: true,
    webhook: { verification: 'shared_secret_and_confirmed', registration: 'dashboard' },
  },
  requires: ['returnUrl', 'items', 'customer.firstName', 'customer.lastName', 'customer.phone', 'customer.registeredAt', 'shipping.line1|billing.line1', 'shipping.city|billing.city', 'shipping.country|billing.country'],

  checkRequest({ currency, shipping, billing }) {
    const country = shipping?.country ?? billing?.country ?? '';
    return CURRENCY[country] === currency ? undefined : `takes ${CURRENCY[country] ?? 'nothing'} for ${country}, not ${currency}`;
  },

  async create(request, context) {
    const { amount, currency, reference, returnUrl, customer = {} } = request;
    const money = (minor: number) => ({ amount: Number(toDecimal(minor, currency)), currency });
    const address = { ...request.billing, ...request.shipping };
    const person = { first_name: customer.firstName, last_name: customer.lastName, phone_number: customer.phone };
    const order = await call(context, '/checkout', {
      total_amount: money(amount), shipping_amount: money(request.shippingAmount ?? 0), tax_amount: money(request.taxAmount ?? 0),
      order_reference_id: reference, order_number: reference, description: (request.description ?? reference).slice(0, 256), country_code: address.country, locale: request.locale === 'ar' ? 'ar_SA' : 'en_US', platform: 'web', is_mobile: false,
      items: request.items!.map((item, index) => {
        const sku = item.reference ?? String(index + 1);
        return compact({ name: item.name, quantity: item.quantity, reference_id: sku, sku, type: item.category, unit_price: money(item.unitAmount), total_amount: money(item.unitAmount * item.quantity), item_url: item.url, image_url: item.imageUrl });
      }),
      consumer: compact({ ...person, email: customer.email }),
      shipping_address: compact({ ...person, line1: address.line1, line2: '', city: address.city, region: address.state ?? '', postal_code: address.postalCode, country_code: address.country }),
      merchant_url: { success: returnUrl, failure: returnUrl, cancel: request.cancelUrl ?? returnUrl },
      risk_assessment: { is_premium_customer: false, account_creation_date: day(customer.registeredAt!), total_order_count: customer.paidOrders ?? 0, date_first_paid: null, date_last_paid: null },
    });
    const [id, page] = [str(order['order_id']), str(order['checkout_url'])];
    if (!id || !page) throw context.fail(undefined, 'accepted the order but returned no payment page', { code: 'ambiguous_outcome' });
    return { id, status: 'requires_action', amount, currency, reference, nextAction: { type: 'redirect', url: page }, raw: order };
  },

  retrieve,

  async capture({ id, amount, currency, payment }, context) {
    // An approved order has to be authorised before Tamara lets it be captured. Accounts can do that by themselves.
    if (obj(payment.raw)['status'] === 'approved') await call(context, `/orders/${encodeURIComponent(id)}/authorise`, {});
    const raw = await call(context, '/payments/capture', { order_id: id, total_amount: { amount: Number(toDecimal(amount, currency)), currency }, shipping_info: { shipped_at: new Date(context.now()).toISOString(), shipping_company: 'not specified' } });
    return { ...toPayment({ total_amount: { amount: Number(toDecimal(amount, currency)), currency }, ...raw, order_id: id }), reference: payment.reference };
  },

  async void({ id, amount, currency, payment }, context) {
    const raw = await call(context, `/orders/${encodeURIComponent(id)}/cancel`, { total_amount: { amount: Number(toDecimal(amount, currency)), currency } });
    return { ...payment, status: STATUS[str(raw['status'])?.toLowerCase() ?? ''] ?? 'unknown', raw };
  },

  async refund({ id, amount, currency, reason, idempotencyKey }, context) {
    const raw = await call(context, `/payments/simplified-refund/${encodeURIComponent(id)}`, { total_amount: { amount: Number(toDecimal(amount, currency)), currency }, comment: reason ?? 'Refund', merchant_refund_id: idempotencyKey });
    const refundId = str(raw['refund_id']);
    if (!refundId) throw context.fail(undefined, 'accepted the refund but returned no id for it', { code: 'ambiguous_outcome' });
    return { id: refundId, status: ['partially_refunded', 'fully_refunded'].includes(str(raw['status']) ?? '') ? 'succeeded' : 'pending', amount, currency, raw };
  },

  async verifyWebhook({ body, header, query }, context) {
    const secret = webhookSecret(context.credentials['notificationToken'], 'notificationToken');
    const token = /^Bearer\s+(\S+)$/i.exec(header('authorization') ?? '')?.[1] ?? query.get('tamaraToken') ?? '';
    if (!isGenuine(token, secret, context.now())) rejectWebhook('The notification token does not match');
    const event = parseWebhookJson(body);
    const id = str(event['order_id']) ?? rejectWebhook('The webhook names no order');
    const data = obj(event['data']);
    return { id: [str(event['event_type']), id, str(data['capture_id']) ?? str(data['refund_id']) ?? str(data['cancel_id'])].filter(Boolean).join(':'), payment: await retrieve(id, context), raw: event };
  },
};

export default connector;
