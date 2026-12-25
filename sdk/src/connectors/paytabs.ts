// Adapted from @rawasi/payments (MIT); transaction types and regional hosts checked against docs.paytabs.com.
import { fromDecimal, toDecimal } from '../money.ts';
import type { Address, Connector, ConnectorContext, Customer, PaymentMethod, PaymentStatus, ProviderPayment, ProviderRefund } from '../types.ts';
import { compact, eventId, hmacHex, obj, parseWebhookJson, rejectWebhook, sameSecret, str, upper, type Json } from '../util.ts';

const HOSTS: Record<string, string> = {
  SA: 'https://secure.paytabs.sa', AE: 'https://secure.paytabs.com', EG: 'https://secure-egypt.paytabs.com',
  OM: 'https://secure-oman.paytabs.com', JO: 'https://secure-jordan.paytabs.com', KW: 'https://secure-kuwait.paytabs.com',
  IQ: 'https://secure-iraq.paytabs.com', MA: 'https://secure-morocco.paytabs.com', QA: 'https://secure-doha.paytabs.com',
  GLOBAL: 'https://secure-global.paytabs.com',
};

/** PayTabs licenses its gateway to others, who run the same API ("PT2") on a host of their own. */
export interface Pt2 {
  id: string;
  name: string;
  /** By region. Without a region credential there is only one host. */
  hosts: string | Record<string, string>;
  countries: readonly string[];
  currencies: readonly string[];
  paymentMethods: readonly PaymentMethod[];
}

function statusOf(code: string | undefined, type: string): PaymentStatus {
  if (code === undefined) return 'requires_action';
  if (code === 'A') return type === 'auth' ? 'authorized' : type === 'void' || type === 'release' ? 'voided' : 'succeeded';
  // H is authorised but held for a fraud review: not yours to fulfil yet.
  return ({ H: 'processing', P: 'processing', V: 'voided', D: 'failed', E: 'failed', X: 'expired' } as const)[code] ?? 'unknown';
}

function toPayment(body: Json): ProviderPayment {
  const result = obj(body['payment_result']);
  const type = str(body['tran_type'])?.toLowerCase() ?? '';
  const code = str(result['response_status']);
  const status = statusOf(code, type);
  const id = str(body['tran_ref']) ?? '';
  const url = str(body['redirect_url']);
  const currency = upper(body['cart_currency']);
  // What was taken can be less than what was asked for, after a card discount.
  const taken = code === 'A' && upper(body['tran_currency']) === currency ? fromDecimal(body['tran_total'], currency) : undefined;
  const card = obj(body['payment_info']);
  const token = str(body['token']);
  const last4 = str(card['payment_description'])?.replace(/\D/g, '').slice(-4);
  return {
    id, transactionId: code === 'A' ? id : undefined, status,
    amount: taken || fromDecimal(body['cart_amount'], currency), currency,
    reference: str(body['cart_id']),
    ...(status === 'requires_action' && url ? { nextAction: { type: 'redirect' as const, url } } : {}),
    ...(status === 'failed' ? { failure: { code: 'declined' as const, message: str(result['response_message']) ?? 'The payment failed', ...(str(result['response_code']) ? { providerCode: str(result['response_code'])! } : {}) } } : {}),
    ...(status === 'succeeded' && token ? { savedCard: compact({ token, brand: upper(card['card_scheme']), last4 }) as { token: string } } : {}),
    raw: body,
  };
}

function toRefund(body: Json): ProviderRefund {
  const code = str(obj(body['payment_result'])['response_status']);
  const currency = upper(body['cart_currency']);
  return {
    id: str(body['tran_ref']) ?? '',
    status: code === 'A' ? 'succeeded' : code === 'P' || code === 'H' ? 'pending' : code === 'D' || code === 'E' || code === 'V' || code === 'X' ? 'failed' : 'unknown',
    amount: fromDecimal(body['cart_amount'], currency), currency, paymentId: str(body['previous_tran_ref']), raw: body,
  };
}

function contact(customer: Customer | undefined, address: Address | undefined) {
  const details = compact({
    name: [customer?.firstName, customer?.lastName].filter(Boolean).join(' ') || undefined,
    email: customer?.email, phone: customer?.phone,
    street1: address?.line1, city: address?.city, state: address?.state, country: address?.country, zip: address?.postalCode,
  });
  return Object.keys(details).length > 0 ? details : undefined;
}

/** A follow-up on an earlier transaction. PayTabs has no idempotency key, so a lost answer stays ambiguous. */
function followUp(type: 'capture' | 'void' | 'refund', input: { id: string; amount: number; currency: string; payment: ProviderPayment; reason?: string | undefined }) {
  return {
    tran_type: type, tran_class: 'ecom', tran_ref: input.id, cart_id: input.payment.reference ?? input.id,
    cart_description: (input.reason ?? type).slice(0, 128), cart_currency: input.currency, cart_amount: toDecimal(input.amount, input.currency),
  };
}

export function pt2(provider: Pt2): Connector {
  async function call(context: ConnectorContext, path: string, json: Json, mutation = true) {
    const { serverKey = '', region = '', profileId } = context.credentials;
    const response = await context.http({
      url: (typeof provider.hosts === 'string' ? provider.hosts : provider.hosts[region]!) + path, mutation, json: { profile_id: profileId, ...json }, headers: { authorization: serverKey },
    });
    if (!response.ok) throw context.fail(response, str(response.body['message']) ?? 'request refused', { providerCode: str(response.body['code']) });
    return response.body;
  }

  return {
    id: provider.id,
    name: provider.name,
    credentials: [
      { name: 'serverKey', description: 'Server key from the dashboard. Also signs callbacks', required: true, primary: true },
      { name: 'profileId', description: 'Profile id', required: true, secret: false },
      ...(typeof provider.hosts === 'string' ? [] : [{ name: 'region', description: 'Where the account is held; keys work only on their own region', required: true, secret: false, values: Object.keys(provider.hosts) }]),
    ],
    capabilities: {
      checkout: 'redirect',
      countries: provider.countries, currencies: provider.currencies, paymentMethods: provider.paymentMethods,
      offersOnly: ['mada'],
      authorize: true, partialCapture: true, partialRefund: true, reportsRefunds: false, saveCard: true,
      webhook: { verification: 'signature', registration: 'per_payment' },
    },
    requires: ['returnUrl'],
    checkRequest: (request) => (request.reference.length > 64 ? 'takes references of at most 64 characters' : undefined),

    async create(request, context) {
      const body = await call(context, '/payment/request', compact({
        tran_type: request.capture ? 'sale' : 'auth', tran_class: 'ecom',
        cart_id: request.reference, cart_description: (request.description ?? request.reference).slice(0, 128),
        cart_currency: request.currency, cart_amount: toDecimal(request.amount, request.currency),
        return: request.returnUrl, callback: request.webhookUrl, paypage_lang: request.locale === 'ar' ? 'ar' : 'en',
        customer_details: contact(request.customer, request.billing),
        payment_methods: request.paymentMethod === 'mada' ? ['mada'] : undefined,
        tokenise: request.saveCard ? 2 : undefined,
      }));
      if (!str(body['tran_ref'])) throw context.fail(undefined, 'accepted the payment but returned no transaction reference', { code: 'ambiguous_outcome' });
      return toPayment(body);
    },

    retrieve: async (id, context) => toPayment(await call(context, '/payment/query', { tran_ref: id }, false)),
    // The capture is a transaction of its own: its reference is the one a refund needs.
    capture: async (input, context) => toPayment(await call(context, '/payment/request', followUp('capture', input))),
    void: async (input, context) => toPayment(await call(context, '/payment/request', followUp('void', input))),

    async refund(input, context) {
      const refund = toRefund(await call(context, '/payment/request', followUp('refund', input)));
      if (refund.status === 'failed') throw context.fail(undefined, str(obj(obj(refund.raw)['payment_result'])['response_message']) ?? 'refused the refund', { code: 'declined' });
      return refund;
    },
    retrieveRefund: async (id, context) => toRefund(await call(context, '/payment/query', { tran_ref: id }, false)),

    async chargeSavedCard(request, context) {
      return toPayment(await call(context, '/payment/request', {
        tran_type: 'sale', tran_class: 'recurring', token: request.token,
        cart_id: request.reference.slice(0, 64), cart_description: (request.description ?? request.reference).slice(0, 128),
        cart_currency: request.currency, cart_amount: toDecimal(request.amount, request.currency),
      }));
    },

    async verifyWebhook({ body, header }, context) {
      if (!sameSecret(header('signature')?.toLowerCase(), hmacHex('sha256', context.credentials['serverKey']!, body))) rejectWebhook();
      const callback = parseWebhookJson(body);
      const id = eventId(callback['tran_ref'], str(obj(callback['payment_result'])['response_status']) ?? 'none');
      if (str(callback['tran_type'])?.toLowerCase() === 'refund') {
        return { id, refund: toRefund(callback), raw: callback };
      }
      return { id, payment: toPayment(callback), raw: callback };
    },
  };
}

export default pt2({
  id: 'paytabs', name: 'PayTabs', hosts: HOSTS,
  countries: ['SA', 'AE', 'EG', 'OM', 'JO', 'KW', 'IQ', 'MA', 'QA'],
  currencies: ['SAR', 'AED', 'EGP', 'OMR', 'JOD', 'KWD', 'QAR', 'BHD', 'MAD', 'USD', 'EUR', 'GBP'],
  paymentMethods: ['card', 'visa', 'mastercard', 'mada', 'knet', 'omannet', 'meeza', 'apple_pay', 'stc_pay'],
});
