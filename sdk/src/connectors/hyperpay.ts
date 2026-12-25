// HyperPay runs on ACI's Open Payment Platform (OPPWA). Lifecycle operations follow Active Merchant's `opp`
// gateway (MIT); the checkout and AES-GCM webhook follow @rawasi/payments (MIT) and Hyperswitch's `aci`
// connector (Apache-2.0).
import { createDecipheriv } from 'node:crypto';
import { fromDecimal, toDecimal } from '../money.ts';
import type { Connector, ConnectorContext, PaymentStatus, ProviderPayment, ProviderRefund, ResolvedAmountRequest } from '../types.ts';
import { eventId, isObject, obj, rejectWebhook, str, upper, webhookSecret, type Json } from '../util.ts';

export interface HyperpayOptions {
  /** Card brands in the form, such as `VISA MASTER`. Taken from `paymentMethod` when left out. */
  brands?: string;
  /** The sandbox's test mode. HyperPay gives most merchants `EXTERNAL`. */
  testMode?: 'EXTERNAL' | 'INTERNAL';
}

const BRANDS: Record<string, string> = {
  mada: 'MADA', visa: 'VISA', mastercard: 'MASTER', amex: 'AMEX', card: 'VISA MASTER', apple_pay: 'APPLEPAY', stc_pay: 'STC_PAY',
};

// Result-code groups as ACI publishes them.
const SUCCESS = /^(000\.000\.|000\.100\.1|000\.[36]|000\.400\.1[12]0)/;
const SUCCESS_REVIEW = /^(000\.400\.0[^3]|000\.400\.100)/;
const PENDING = /^(000\.200|800\.400\.5|100\.400\.500)/;
/** Lost contact with the bank, or an internal error: the money may have moved. */
const UNCERTAIN = /^(900\.[1234]00|000\.400\.030|999\.)/;
const NOT_FOUND = '200.300.404';

export function oppwaStatus(code: string, type: string | undefined): PaymentStatus {
  if (SUCCESS.test(code) || SUCCESS_REVIEW.test(code)) return type === 'PA' ? 'authorized' : type === 'RV' ? 'voided' : 'succeeded';
  if (PENDING.test(code)) return code.startsWith('000.200') ? 'requires_action' : 'processing';
  if (UNCERTAIN.test(code)) return 'unknown';
  return /^\d{3}\.\d{3}\.\d{3}$/.test(code) ? 'failed' : 'unknown';
}

const host = (context: ConnectorContext) => (context.environment === 'production' ? 'https://eu-prod.oppwa.com' : 'https://eu-test.oppwa.com');

/** Ids carry the entity that made them, `mada.…` or `default.…`: every later call must name it. */
function entityOf(id: string, context: ConnectorContext) {
  const [entity = '', native = ''] = id.split(/\.(.*)/s);
  const entityId = entity === 'mada' ? context.credentials['madaEntityId'] : context.credentials['entityId'];
  if (!native || !entityId) throw context.fail(undefined, `no entity is configured for this payment id`, { code: 'configuration_error' });
  return { entity, entityId, native };
}

async function call(context: ConnectorContext, path: string, form?: Record<string, string | undefined>) {
  const response = await context.http({
    url: host(context) + path, mutation: form !== undefined, ...(form ? { form } : {}),
    headers: { authorization: `Bearer ${context.credentials['accessToken']}` },
  });
  const code = str(obj(response.body['result'])['code']);
  const message = str(obj(response.body['result'])['description']) ?? 'gave no result code';
  // A decline can arrive with a 4xx and a code: that is an answer about the payment, not a failed call.
  if (code === undefined) throw context.fail(response, message, response.ok && form ? { code: 'ambiguous_outcome' } : {});
  if (code === NOT_FOUND) throw context.fail(response, message, { code: 'not_found', providerCode: code });
  return { body: response.body, code, message, response };
}

function toPayment(body: Json, code: string, id: string, entity: string): ProviderPayment {
  const status = oppwaStatus(code, str(body['paymentType']));
  const currency = upper(body['currency']);
  const transaction = str(body['id']);
  const moved = ['succeeded', 'authorized', 'voided'].includes(status);
  return {
    id, transactionId: moved && transaction ? `${entity}.pay_${transaction}` : undefined, status,
    amount: fromDecimal(body['amount'], currency), currency, reference: str(body['merchantTransactionId']),
    ...(status === 'failed' ? { failure: { code: 'declined' as const, providerCode: code, message: str(obj(body['result'])['description']) ?? 'The payment failed' } } : {}),
    raw: body,
  };
}

function testMode(context: ConnectorContext, mode: string = 'EXTERNAL'): Record<string, string> {
  return context.environment === 'production' ? {} : { testMode: mode };
}

async function followUp(paymentType: 'CP' | 'RV' | 'RF', input: ResolvedAmountRequest, context: ConnectorContext) {
  const { entity, entityId, native } = entityOf(input.id, context);
  if (!native.startsWith('pay_')) throw context.fail(undefined, 'needs the transactionId of a paid or authorized payment', { code: 'invalid_request' });
  const answer = await call(context, `/v1/payments/${encodeURIComponent(native.slice(4))}`, {
    entityId, paymentType, ...testMode(context), 
    // A capture keeps your reference, so its webhook can be matched. A refund gets its own.
    merchantTransactionId: paymentType === 'RF' ? input.idempotencyKey.slice(0, 255) : input.payment.reference,
    ...(paymentType === 'RV' ? {} : { amount: toDecimal(input.amount, input.currency), currency: input.currency }),
  });
  const status = oppwaStatus(answer.code, paymentType === 'RV' ? 'RV' : undefined);
  if (status === 'unknown') throw context.fail(answer.response, answer.message, { code: 'ambiguous_outcome', providerCode: answer.code });
  if (status === 'failed') throw context.fail(answer.response, answer.message, { code: 'declined', providerCode: answer.code });
  return { ...answer, entity, status };
}

const connector: Connector = {
  id: 'hyperpay',
  name: 'HyperPay',
  credentials: [
    { name: 'accessToken', description: 'Access token', required: true, primary: true },
    { name: 'entityId', description: 'Entity id for Visa and Mastercard', required: true, secret: false },
    { name: 'madaEntityId', description: 'Entity id for mada, which HyperPay issues separately', secret: false },
    { name: 'webhookSecret', description: 'The 64-character hexadecimal key from the webhook settings' },
  ],
  capabilities: {
    checkout: 'widget',
    countries: ['SA', 'AE', 'JO', 'EG', 'BH', 'KW', 'QA', 'OM'],
    currencies: ['SAR', 'AED', 'JOD', 'EGP', 'BHD', 'KWD', 'QAR', 'OMR', 'USD', 'EUR', 'GBP'],
    paymentMethods: ['card', 'visa', 'mastercard', 'amex', 'mada', 'apple_pay', 'stc_pay'],
    offersOnly: ['card', 'visa', 'mastercard', 'amex', 'mada', 'apple_pay', 'stc_pay'],
    authorize: true, partialCapture: true, partialRefund: true, reportsRefunds: false,
    webhook: { verification: 'encryption', registration: 'dashboard' },
  },
  cardFields: () => ({ how: 'widget', settings: {} }),
  checkRequest: (request, credentials) => (request.paymentMethod === 'mada' && !credentials['madaEntityId'] ? 'needs the madaEntityId credential for mada' : undefined),

  async create(request, context) {
    const options = request.providerOptions?.hyperpay;
    const entity = request.paymentMethod === 'mada' ? 'mada' : 'default';
    const { customer, billing } = request;
    const { body, code, message, response } = await call(context, '/v1/checkouts', {
      entityId: entity === 'mada' ? context.credentials['madaEntityId'] : context.credentials['entityId'],
      amount: toDecimal(request.amount, request.currency), currency: request.currency, paymentType: request.capture ? 'DB' : 'PA',
      merchantTransactionId: request.reference, integrity: 'true',
      'customer.email': customer?.email, 'customer.givenName': customer?.firstName, 'customer.surname': customer?.lastName, 'customer.mobile': customer?.phone,
      'billing.street1': billing?.line1, 'billing.city': billing?.city, 'billing.state': billing?.state, 'billing.country': billing?.country, 'billing.postcode': billing?.postalCode,
      ...testMode(context, options?.testMode),
    });
    const checkoutId = str(body['id']);
    if (!code.startsWith('000.200') || !checkoutId) throw context.fail(response, message, { code: 'invalid_request', providerCode: code });
    const integrity = str(body['integrity']);
    return {
      id: `${entity}.${checkoutId}`, status: 'requires_action', amount: request.amount, currency: request.currency, reference: request.reference,
      nextAction: {
        type: 'widget', scriptUrl: `${host(context)}/v1/paymentWidgets.js?checkoutId=${encodeURIComponent(checkoutId)}`,
        ...(integrity ? { integrity } : {}),
        brands: options?.brands ?? BRANDS[request.paymentMethod ?? 'card'] ?? 'VISA MASTER',
      },
      raw: body,
    };
  },

  async retrieve(id, context) {
    const { entity, entityId, native } = entityOf(id, context);
    const query = `?entityId=${encodeURIComponent(entityId)}`;
    const { body, code } = await call(context, native.startsWith('pay_')
      ? `/v1/payments/${encodeURIComponent(native.slice(4))}${query}`
      : `/v1/checkouts/${encodeURIComponent(native)}/payment${query}`);
    return toPayment(body, code, id, entity);
  },

  async capture(input, context) {
    const { body, code, entity } = await followUp('CP', input, context);
    return { ...toPayment(body, code, input.payment.id, entity), reference: input.payment.reference };
  },

  async void(input, context) {
    const { body, code, entity } = await followUp('RV', input, context);
    return { ...toPayment({ ...body, paymentType: 'RV' }, code, input.payment.id, entity), amount: input.amount, currency: input.currency, reference: input.payment.reference };
  },

  async refund(input, context): Promise<ProviderRefund> {
    const { body, entity, status } = await followUp('RF', input, context);
    return { id: `${entity}.pay_${str(body['id'])}`, status: status === 'succeeded' ? 'succeeded' : 'pending', amount: input.amount, currency: input.currency, raw: body };
  },

  async verifyWebhook({ body, header }, context) {
    const key = webhookSecret(context.credentials['webhookSecret'], 'webhookSecret');
    const iv = header('x-initialization-vector') ?? '';
    const tag = header('x-authentication-tag') ?? '';
    if (!/^[0-9a-f]{64}$/i.test(key)) throw context.fail(undefined, 'webhookSecret must be 64 hexadecimal characters', { code: 'configuration_error' });
    // A shortened tag is easier to forge, so its full length is checked here as well as by Node.
    if (!/^(?:[0-9a-f]{2})+$/i.test(iv) || !/^[0-9a-f]{32}$/i.test(tag)) rejectWebhook('The webhook has no valid encryption headers');
    let event: unknown;
    try {
      const text = body.trim();
      const cipher = text.startsWith('{') ? String(JSON.parse(text).encryptedBody) : text;
      if (!/^(?:[0-9a-f]{2})+$/i.test(cipher)) throw new Error('not hexadecimal');
      const decipher = createDecipheriv('aes-256-gcm', Buffer.from(key, 'hex'), Buffer.from(iv, 'hex'), { authTagLength: 16 }).setAuthTag(Buffer.from(tag, 'hex'));
      event = JSON.parse(Buffer.concat([decipher.update(Buffer.from(cipher, 'hex')), decipher.final()]).toString('utf8'));
    } catch {
      rejectWebhook('The webhook does not decrypt with this key');
    }
    const payload = obj(isObject(event) ? event['payload'] : undefined);
    const code = str(obj(payload['result'])['code']);
    const type = str(payload['paymentType']);
    const id = eventId(payload['id'], code);
    if (obj(event)['type'] !== 'PAYMENT' || !code) return { id, raw: event };
    const entity = payload['paymentBrand'] === 'MADA' && context.credentials['madaEntityId'] ? 'mada' : 'default';
    if (type === 'RF') {
      const status = oppwaStatus(code, undefined);
      const currency = upper(payload['currency']);
      const parent = str(payload['referencedId']);
      return {
        id, raw: event,
        refund: {
          id: `${entity}.pay_${str(payload['id'])}`, amount: fromDecimal(payload['amount'], currency), currency, raw: payload,
          status: status === 'succeeded' ? 'succeeded' : status === 'failed' ? 'failed' : status === 'unknown' ? 'unknown' : 'pending',
          ...(parent ? { paymentId: `${entity}.pay_${parent}` } : {}),
        },
      };
    }
    // `ndc` is the checkout id that `create` returned.
    const checkoutId = str(payload['ndc']);
    return { id, payment: toPayment(payload, code, checkoutId ? `${entity}.${checkoutId}` : `${entity}.pay_${str(payload['id'])}`, entity), raw: event };
  },
};

export default connector;
