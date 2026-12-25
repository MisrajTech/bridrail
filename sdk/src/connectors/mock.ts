import { PaymentError } from '../errors.ts';
import type { Connector, PaymentStatus, ProviderPayment } from '../types.ts';
import { hmacHex, parseWebhookJson, rejectWebhook, sameSecret, sha256Hex, str, type Json } from '../util.ts';

// A provider that does not exist: no network, no account, no money. The whole payment lives in its id, so
// it also works across processes. The amount's last two digits choose what happens.
//   01 declined after the customer returns   02 held for review      03 expired
//   91 create answers 503 before accepting   92 create gives no answer (ambiguous)

interface State { a: number; c: string; r: string; s?: PaymentStatus; f?: number; m?: boolean }

const pack = (state: State) => Buffer.from(JSON.stringify(state)).toString('base64url');
function unpack(id: string): State {
  try {
    return JSON.parse(Buffer.from(id, 'base64url').toString('utf8')) as State;
  } catch {
    throw new PaymentError('not_found', 'The mock provider made no such id', { provider: 'mock' });
  }
}

function toPayment(state: State): ProviderPayment {
  const outcomes: Record<number, PaymentStatus> = { 1: 'failed', 2: 'processing', 3: 'expired' };
  const status = state.s ?? outcomes[state.a % 100] ?? (state.m ? 'authorized' : 'succeeded');
  const id = pack(state);
  return {
    id, transactionId: status === 'succeeded' || status === 'authorized' ? id : undefined, status, amount: state.a, currency: state.c,
    amountRefunded: state.f, reference: state.r,
    ...(status === 'failed' ? { failure: { code: 'declined' as const, providerCode: '05', message: 'Do not honour (mock)' } } : {}),
    raw: { mock: true, ...state },
  };
}

/** Signs a body the way the mock provider would, to try your webhook handler. */
export function signMockWebhook(body: string, webhookSecret = 'mock-webhook-secret'): Record<string, string> {
  return { 'x-mock-signature': hmacHex('sha256', webhookSecret, body) };
}

const connector: Connector = {
  id: 'mock',
  name: 'Mock provider (offline)',
  credentials: [{ name: 'webhookSecret', description: 'Defaults to mock-webhook-secret' }],
  capabilities: {
    checkout: 'redirect',
    countries: ['SA', 'AE', 'KW', 'BH', 'QA', 'OM', 'IQ', 'JO', 'EG', 'TR'],
    currencies: ['SAR', 'AED', 'KWD', 'BHD', 'QAR', 'OMR', 'IQD', 'JOD', 'EGP', 'TRY', 'USD', 'EUR'],
    paymentMethods: ['card', 'visa', 'mastercard', 'mada', 'knet', 'benefit', 'omannet', 'naps', 'troy', 'meeza', 'apple_pay', 'stc_pay'],
    authorize: true, partialCapture: true, partialRefund: true, reportsRefunds: false,
    webhook: { verification: 'signature', registration: 'per_payment' },
  },
  checkCredentials: (_credentials, environment) => (environment === 'production' ? 'the mock provider takes no money and does not run in production' : undefined),

  async create(request, context) {
    if (request.amount % 100 === 91) throw context.fail(undefined, 'is down (mock)', { code: 'provider_unavailable' });
    if (request.amount % 100 === 92) throw context.fail(undefined, 'gave no answer (mock)', { code: 'ambiguous_outcome', outcome: 'unknown' });
    const id = pack({ a: request.amount, c: request.currency, r: request.reference, ...(request.capture ? {} : { m: true }) });
    return { id, status: 'requires_action', amount: request.amount, currency: request.currency, reference: request.reference, nextAction: { type: 'redirect', url: `https://mock.invalid/pay/${id}` }, raw: { mock: true } };
  },
  // The mock customer always finishes paying before you ask.
  retrieve: async (id) => toPayment(unpack(id)),
  capture: async ({ id, amount }) => toPayment({ ...unpack(id), a: amount, s: 'succeeded' }),
  void: async ({ id }) => toPayment({ ...unpack(id), s: 'voided' }),
  refund: async ({ id, amount, currency, idempotencyKey }) => ({ id: `re_${sha256Hex(id + idempotencyKey).slice(0, 16)}`, status: 'succeeded', amount, currency, raw: { mock: true } }),

  async verifyWebhook({ body, header }, context) {
    if (!sameSecret(header('x-mock-signature'), signMockWebhook(body, context.credentials['webhookSecret'])['x-mock-signature'])) rejectWebhook();
    const event: Json = parseWebhookJson(body);
    const id = str(event['paymentId'])?.replace(/^mock:/, '');
    return id ? { id: str(event['id']) ?? id, payment: toPayment(unpack(id)), raw: event } : { id: str(event['id']) ?? '', raw: event };
  },
};

export default connector;
