// From Paylink's developer documentation (developer.paylink.sa).
import { fromDecimal, toDecimal } from '../money.ts';
import type { Connector, ConnectorContext, PaymentMethod, PaymentStatus, ProviderPayment } from '../types.ts';
import { compact, first, obj, parseWebhookJson, rejectWebhook, sameSecret, str, webhookSecret, type Json } from '../util.ts';

const STATUS: Record<string, PaymentStatus> = { pending: 'requires_action', paid: 'succeeded', canceled: 'canceled', cancelled: 'canceled' };
const BRAND: Partial<Record<PaymentMethod, string>> = { mada: 'mada', card: 'visaMastercard', visa: 'visaMastercard', mastercard: 'visaMastercard', amex: 'amex', stc_pay: 'stcpay', urpay: 'urpay', tabby: 'tabby', tamara: 'tamara' };

const host = (context: ConnectorContext) => `https://${context.environment === 'production' ? 'restapi' : 'restpilot'}.paylink.sa`;

async function call(context: ConnectorContext, path: string, json?: Json, mutation = json !== undefined): Promise<Json> {
  const { apiId, secretKey } = context.credentials;
  const send = async (to: string, body: Json | undefined, headers: Record<string, string>, changes: boolean) => {
    const response = await context.http({ url: host(context) + to, mutation: changes, ...(body ? { json: body } : {}), headers });
    if (!response.ok) throw context.fail(response, str(response.body['detail']) ?? str(response.body['title']) ?? 'request refused');
    return response.body;
  };
  // A token lives for half an hour. Asking each time keeps nothing secret in memory.
  const token = str((await send('/api/auth', { apiId, secretKey, persistToken: false }, {}, false))['id_token']);
  if (!token) throw context.fail(undefined, 'gave no access token', { code: 'authentication_error' });
  return send(path, json, { authorization: `Bearer ${token}` }, mutation);
}

function toPayment(invoice: Json, id: string): ProviderPayment {
  const request = obj(invoice['gatewayOrderRequest']);
  const currency = str(request['currency']) ?? 'SAR';
  const failure = first(invoice['paymentErrors'] as Json[] | undefined);
  let status = STATUS[str(invoice['orderStatus'])?.toLowerCase() ?? ''] ?? 'unknown';
  // "Canceled" also covers invoices that were paid and given back.
  if (status === 'canceled' && invoice['paymentReceipt']) status = 'refunded';
  return {
    id, status, currency, amount: fromDecimal(invoice['amount'], currency), reference: str(request['orderNumber']), transactionId: status === 'succeeded' || status === 'refunded' ? id : undefined,
    ...(status === 'requires_action' && str(invoice['url']) ? { nextAction: { type: 'redirect' as const, url: str(invoice['url'])! } } : {}),
    // A declined card leaves the invoice open for another try.
    ...(status === 'requires_action' && failure ? { failure: { code: 'declined' as const, message: str(failure['errorTitle']) ?? 'The card was declined', ...compact({ providerCode: str(failure['errorCode']) }) } } : {}),
    raw: invoice,
  };
}

const retrieve = async (id: string, context: ConnectorContext) => toPayment(await call(context, `/api/getInvoice/${encodeURIComponent(id)}`), id);

const connector: Connector = {
  id: 'paylink',
  name: 'Paylink',
  credentials: [
    { name: 'secretKey', description: 'Secret key', required: true, primary: true },
    { name: 'apiId', description: 'API id, such as APP_ID_…', required: true, secret: false },
    { name: 'webhookSecret', description: 'The bearer token you gave the webhook: its header is "Authorization: Bearer …"' },
  ],
  capabilities: {
    checkout: 'redirect', countries: ['SA'], currencies: ['SAR'], paymentMethods: ['card', 'visa', 'mastercard', 'amex', 'mada', 'stc_pay', 'urpay', 'tabby', 'tamara'],
    offersOnly: ['mada', 'amex', 'stc_pay', 'urpay', 'tabby', 'tamara'],
    webhook: { verification: 'shared_secret_and_confirmed', registration: 'dashboard' },
  },
  requires: ['returnUrl', 'customer.firstName', 'customer.phone'],
  checkRequest: ({ amount }) => (amount < 500 ? 'takes SAR 5.00 or more' : undefined),

  async create(request, context) {
    const { currency, customer = {}, items } = request;
    const price = (minor: number) => Number(toDecimal(minor, currency));
    const brand = request.paymentMethod && BRAND[request.paymentMethod];
    const invoice = await call(context, '/api/addInvoice', compact({
      orderNumber: request.reference, amount: price(request.amount), currency, callBackUrl: request.returnUrl, cancelUrl: request.cancelUrl,
      clientName: [customer.firstName, customer.lastName].filter(Boolean).join(' '), clientMobile: customer.phone, clientEmail: customer.email, supportedCardBrands: brand ? [brand] : undefined,
      products: items?.length ? items.map((item) => ({ title: item.name, price: price(item.unitAmount), qty: item.quantity })) : [{ title: request.description ?? request.reference, price: price(request.amount), qty: 1 }],
    }));
    const [id, url] = [str(invoice['transactionNo']), str(invoice['url'])];
    if (!id || !url) throw context.fail(undefined, 'accepted the invoice but returned no payment page', { code: 'ambiguous_outcome' });
    return { id, status: 'requires_action', amount: request.amount, currency, reference: request.reference, nextAction: { type: 'redirect', url }, raw: invoice };
  },

  retrieve,

  async void({ id, payment }, context) {
    if (payment.status !== 'requires_action') throw context.fail(undefined, 'can only cancel an invoice that is not paid', { code: 'invalid_request' });
    const raw = await call(context, '/api/cancelInvoice', { transactionNo: id });
    if (str(raw['success']) !== 'true' && raw['success'] !== true) throw context.fail(undefined, 'did not confirm the cancellation', { code: 'ambiguous_outcome' });
    return { ...payment, status: 'canceled', nextAction: undefined, raw };
  },

  async verifyWebhook({ body, header }, context) {
    const token = /^Bearer\s+(\S+)$/i.exec(header('authorization') ?? '')?.[1];
    if (!sameSecret(token, webhookSecret(context.credentials['webhookSecret'], 'webhookSecret'))) rejectWebhook('The webhook token does not match');
    const event = parseWebhookJson(body);
    const id = str(event['transactionNo']) ?? rejectWebhook('The webhook names no invoice');
    return { id: `${id}:${str(event['orderStatus'])}`, payment: await retrieve(id, context), raw: event };
  },
};

export default connector;
