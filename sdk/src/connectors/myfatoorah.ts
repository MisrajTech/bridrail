// Adapted from @paykernel/gateway-myfatoorah (MIT): hosts, V3 create body, Webhook V2 signature and the
// provider's own spellings of its statuses.
import { fromDecimal, toDecimal } from '../money.ts';
import type { Connector, ConnectorContext, PaymentStatus, ProviderPayment, ProviderRefund } from '../types.ts';
import { compact, hmacBase64, obj, parseWebhookJson, rejectWebhook, sameSecret, sha256Hex, splitPhone, str, webhookSecret, type Json } from '../util.ts';

const LIVE: Record<string, { host: string; currency: string }> = {
  KW: { host: 'https://api.myfatoorah.com', currency: 'KWD' }, BH: { host: 'https://api.myfatoorah.com', currency: 'BHD' },
  JO: { host: 'https://api.myfatoorah.com', currency: 'JOD' }, OM: { host: 'https://api.myfatoorah.com', currency: 'OMR' },
  AE: { host: 'https://api-ae.myfatoorah.com', currency: 'AED' }, SA: { host: 'https://api-sa.myfatoorah.com', currency: 'SAR' },
  QA: { host: 'https://api-qa.myfatoorah.com', currency: 'QAR' }, EG: { host: 'https://api-eg.myfatoorah.com', currency: 'EGP' },
};
const SANDBOX = { host: 'https://apitest.myfatoorah.com', currency: 'KWD' };

const STATUS: Record<string, PaymentStatus> = {
  PENDING: 'requires_action', PAID: 'succeeded', CANCELED: 'canceled', CANCELLED: 'canceled', EXPIRED: 'expired', FAILED: 'failed',
};

const account = (country: string, environment: string) => (environment === 'production' ? LIVE[country]! : SANDBOX);
const baseCurrency = (context: ConnectorContext) => account(context.credentials['country']!, context.environment).currency;

async function call(context: ConnectorContext, path: string, json: Json, mutation: boolean) {
  const response = await context.http({
    url: account(context.credentials['country']!, context.environment).host + path, json, mutation,
    headers: { authorization: `Bearer ${context.credentials['apiToken']}` },
  });
  const { body } = response;
  if (!response.ok || body['IsSuccess'] !== true) {
    const validation = Array.isArray(body['ValidationErrors']) ? (body['ValidationErrors'] as Json[]).map((e) => `${str(e['Name'])}: ${str(e['Error'])}`).join('; ') : undefined;
    // IsSuccess: false refuses the request. A success with neither value says nothing.
    if (response.ok && body['IsSuccess'] !== false) throw context.fail(response, 'gave an unreadable answer', mutation ? { code: 'ambiguous_outcome' } : {});
    throw context.fail(response, validation || str(body['Message']) || 'request refused', { code: response.status === 404 ? 'not_found' : 'invalid_request' });
  }
  return obj(body['Data']);
}

function refundStatus(value: unknown): ProviderRefund['status'] {
  const status = str(value)?.toUpperCase();
  return status === 'REFUNDED' ? 'succeeded' : status === 'PENDING' ? 'pending' : status === 'CANCELED' || status === 'CANCELLED' ? 'failed' : 'unknown';
}

/** Webhook V2 signs a short list of fields, not the body. */
export function myfatoorahSignedText(event: Json): string {
  const data = obj(event['Data']);
  const field = (value: unknown) => (value === null || value === undefined ? '' : String(value));
  if (obj(event['Event'])['Name'] === 'REFUND_STATUS_CHANGED') {
    const refund = obj(data['Refund']);
    return `Refund.Id=${field(refund['Id'])},Refund.Status=${field(refund['Status'])},Amount.ValueInBaseCurrency=${field(obj(data['Amount'])['ValueInBaseCurrency'])},ReferencedInvoice.Id=${field(obj(data['ReferencedInvoice'])['Id'])}`;
  }
  const invoice = obj(data['Invoice']);
  const transaction = obj(data['Transaction']);
  return `Invoice.Id=${field(invoice['Id'])},Invoice.Status=${field(invoice['Status'])},Transaction.Status=${field(transaction['Status'])},Transaction.PaymentId=${field(transaction['PaymentId'])},Invoice.ExternalIdentifier=${field(invoice['ExternalIdentifier'])}`;
}

async function find(context: ConnectorContext, Key: string, KeyType: 'InvoiceId' | 'CustomerReference'): Promise<ProviderPayment> {
  const data = await call(context, '/v2/GetPaymentStatus', { Key, KeyType }, false);
  const id = str(data['InvoiceId']) ?? Key;
  const status = STATUS[str(data['InvoiceStatus'])?.toUpperCase() ?? ''] ?? 'unknown';
  const currency = baseCurrency(context);
  return {
    id, transactionId: status === 'succeeded' ? id : undefined, status,
    amount: fromDecimal(data['InvoiceValue'], currency), currency, reference: str(data['CustomerReference']), raw: data,
  };
}

const connector: Connector = {
  id: 'myfatoorah',
  name: 'MyFatoorah',
  credentials: [
    { name: 'apiToken', description: 'API token from the portal', required: true, primary: true },
    { name: 'country', description: 'Country of the portal account', required: true, secret: false, values: Object.keys(LIVE) },
    { name: 'webhookSecret', description: 'Webhook V2 secret key from the portal' },
  ],
  capabilities: {
    checkout: 'redirect',
    countries: Object.keys(LIVE),
    currencies: ['KWD', 'BHD', 'JOD', 'OMR', 'AED', 'SAR', 'QAR', 'EGP'],
    paymentMethods: ['card', 'visa', 'mastercard', 'knet', 'mada', 'benefit', 'apple_pay'],
    partialRefund: true, reportsRefunds: false,
    webhook: { verification: 'signature', registration: 'per_payment' },
  },
  requires: ['returnUrl'],
  checkRequest(request, credentials, environment) {
    // Refunds and status reports are always in the account's own currency. Charging in another one would
    // make amounts impossible to compare safely.
    const { currency } = account(credentials['country']!, environment);
    if (request.currency !== currency) return `reports and refunds in ${currency} ${environment === 'sandbox' ? '(the sandbox is always a Kuwaiti account)' : 'on this account'}; create the payment in ${currency}`;
    return undefined;
  },

  async create(request, context) {
    const { customer } = request;
    const phone = splitPhone(customer?.phone);
    const data = await call(context, '/v3/payments', compact({
      Order: { Amount: Number(toDecimal(request.amount, request.currency)), Currency: request.currency, ExternalIdentifier: request.reference },
      IntegrationUrls: compact({ Redirection: request.returnUrl, Webhook: request.webhookUrl }),
      // The webhook's Invoice.ExternalIdentifier and the CustomerReference lookup are filled from here.
      Customer: compact({
        Reference: request.reference, Name: [customer?.firstName, customer?.lastName].filter(Boolean).join(' ') || undefined,
        Email: customer?.email, Mobile: phone && { CountryCode: `+${phone.countryCode}`, Number: phone.number },
      }),
      Language: request.locale === 'ar' ? 'AR' : 'EN',
    }), true);
    const id = str(data['InvoiceId']);
    const url = str(data['PaymentURL']);
    if (!id || !url) throw context.fail(undefined, 'accepted the payment but returned no invoice or payment page', { code: 'ambiguous_outcome' });
    return { id, status: 'requires_action', amount: request.amount, currency: request.currency, reference: request.reference, nextAction: { type: 'redirect', url }, raw: data };
  },

  retrieve: (id, context) => find(context, id, 'InvoiceId'),

  async findByReference(reference, context) {
    try {
      return await find(context, reference, 'CustomerReference');
    } catch (error) {
      if ((error as { code?: string }).code === 'not_found' || (error as { code?: string }).code === 'invalid_request') return undefined;
      throw error;
    }
  },

  async refund({ id, amount, currency, reason, idempotencyKey }, context) {
    const data = await call(context, '/v2/MakeRefund', {
      KeyType: 'InvoiceId', Key: id, ServiceChargeOnCustomer: false, Amount: Number(toDecimal(amount, currency)),
      ExternalIdentifier: idempotencyKey, Comment: reason ?? 'Refund',
    }, true);
    const refundId = str(data['RefundId']);
    if (!refundId) throw context.fail(undefined, 'accepted the refund but returned no refund id', { code: 'ambiguous_outcome' });
    // Accepted is not refunded: MyFatoorah confirms later, by webhook or `retrieveRefund`.
    return { id: `${id}.${refundId}`, status: 'pending', amount, currency, raw: data };
  },

  async retrieveRefund(id, context) {
    const [invoiceId = '', refundId] = id.split('.');
    const data = await call(context, '/v2/GetRefundStatus', { KeyType: 'InvoiceId', Key: invoiceId }, false);
    const refund = ((data['RefundStatusResult'] ?? []) as Json[]).find((entry) => str(entry['RefundId']) === refundId);
    if (!refund) throw context.fail(undefined, 'has no such refund', { code: 'not_found' });
    const currency = baseCurrency(context);
    return { id, paymentId: invoiceId, status: refundStatus(refund['RefundStatus']), amount: fromDecimal(refund['RefundAmount'] ?? refund['Amount'], currency), currency, raw: refund };
  },

  async verifyWebhook({ body, header }, context) {
    const event = parseWebhookJson(body);
    const secret = webhookSecret(context.credentials['webhookSecret'], 'webhookSecret');
    const signature = header('myfatoorah-signature');
    if (!sameSecret(signature, hmacBase64('sha256', secret, myfatoorahSignedText(event)))) rejectWebhook();
    const meta = obj(event['Event']);
    const data = obj(event['Data']);
    // Its own reference is outside the signature, so whoever holds one genuine webhook could send it again under others.
    const id = `${str(meta['Name']) ?? 'event'}:${sha256Hex(myfatoorahSignedText(event)).slice(0, 32)}`;
    const currency = baseCurrency(context);
    if (meta['Name'] === 'REFUND_STATUS_CHANGED') {
      const refund = obj(data['Refund']);
      const invoiceId = str(obj(data['ReferencedInvoice'])['Id']) ?? '';
      return {
        id, raw: event,
        refund: { id: `${invoiceId}.${str(refund['Id'])}`, paymentId: invoiceId, status: refundStatus(refund['Status']), amount: fromDecimal(obj(data['Amount'])['ValueInBaseCurrency'], currency), currency, raw: data },
      };
    }
    if (meta['Name'] !== 'PAYMENT_STATUS_CHANGED') return { id, raw: event };
    const invoice = obj(data['Invoice']);
    const invoiceId = str(invoice['Id']) ?? '';
    // The amount is outside the signature, so it is read from MyFatoorah rather than from the webhook.
    return { id, payment: { ...(await find(context, invoiceId, 'InvoiceId')), ...compact({ reference: str(invoice['ExternalIdentifier']) }) }, raw: event };
  },
};

export default connector;
