// Al Rajhi Bank's gateway, run by neoleap ("ARB", bank-hosted flow). Encryption, fields and results follow two MIT
// clients for Laravel: egyjs/ARB-Payment-Gateway and YacoubAl-hardari/alrajhi-payment-gateway. Not taken from them:
// turning TLS checks off, and trusting a notification that has no signature.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { fromDecimal, toDecimal } from '../money.ts';
import type { Connector, ConnectorContext, PaymentStatus, ProviderPayment } from '../types.ts';
import { first, isObject, obj, rejectWebhook, sameSecret, str, upper, webhookSecret, type Json } from '../util.ts';

const HOSTS = { sandbox: 'https://securepayments.alrajhibank.com.sa', production: 'https://digitalpayments.neoleap.com.sa' };
const IV = 'PGKEYENCDECIVSPC'; // Fixed by the bank.
const ACTION = { sell: '1', refund: '2', ask: '8' };
const STATUS: Record<string, PaymentStatus> = {
  CAPTURED: 'succeeded', 'NOT CAPTURED': 'failed', DECLINED: 'failed', FAILED: 'failed', ERROR: 'failed', 'DENIED BY RISK': 'failed', 'NOT APPROVED': 'failed',
  VOIDED: 'voided', CANCELLED: 'canceled', CANCELED: 'canceled', PENDING: 'processing', PROCESSING: 'processing', 'HOST TIMEOUT': 'processing',
};

const key = (context: ConnectorContext) => Buffer.from(context.credentials['resourceKey']!, 'utf8');
const seal = (context: ConnectorContext, data: Json) => {
  const cipher = createCipheriv('aes-256-cbc', key(context), IV);
  return Buffer.concat([cipher.update(JSON.stringify([data]), 'utf8'), cipher.final()]).toString('hex').toUpperCase();
};
function open(context: ConnectorContext, sealed: string): Json {
  const decipher = createDecipheriv('aes-256-cbc', key(context), IV);
  const text = Buffer.concat([decipher.update(Buffer.from(sealed, 'hex')), decipher.final()]).toString('utf8');
  return obj(only(JSON.parse(/^\s*[[{]/.test(text) ? text : decodeURIComponent(text.replaceAll('+', ' ')))));
}
/** The bank wraps every object in a list of one. */
const only = (value: unknown): unknown => (Array.isArray(value) ? first(value) : value);

/** `15000.order-123-1a2b3c4d`: asking about a payment takes its amount and our tracking number. */
const parts = (id: string) => { const [, minor, trackId] = /^(\d+)\.(.+)$/.exec(id) ?? []; return minor && trackId ? { minor: Number(minor), trackId } : undefined; };

async function call(context: ConnectorContext, path: 'hosted' | 'tranportal', data: Json, mutation: boolean, urls: Json = {}): Promise<Json> {
  const { tranportalId: id, tranportalPassword: password } = context.credentials;
  const response = await context.http({ url: `${HOSTS[context.environment]}/pg/payment/${path}.htm`, mutation, shown: { ...data, currencyCode: '682', ...urls }, json: [{ id, trandata: seal(context, { ...data, id, password, currencyCode: '682', ...urls }), ...urls }] });
  const answer = obj(only(response.body['data']));
  const status = str(answer['status']);
  if (!response.ok || status !== '1') {
    throw context.fail(response, str(answer['errorText']) ?? 'request refused', { providerCode: str(answer['error']), ...(status === undefined ? { code: 'ambiguous_outcome' as const } : { code: 'invalid_request' as const }) });
  }
  if (path === 'hosted') return answer;
  try {
    return open(context, str(answer['trandata']) ?? '');
  } catch {
    throw context.fail(undefined, 'answered with something this resource key does not open', { code: mutation ? 'ambiguous_outcome' : 'provider_error' });
  }
}

/** The bank writes `NOT CAPTURED` and `NOT_CAPTURED`. A word that is not in the list says nothing. */
const statusOf = (answer: Json): PaymentStatus => STATUS[upper(answer['result'])?.replaceAll('_', ' ') ?? ''] ?? 'unknown';

function toPayment(answer: Json, id: string): ProviderPayment {
  const { minor, trackId } = parts(id)!;
  const status = statusOf(answer);
  const amount = fromDecimal(answer['amt'], 'SAR');
  return {
    id, status, currency: 'SAR', amount: amount ?? minor, reference: trackId.replace(/-[0-9a-f]{8}$/, ''),
    transactionId: status === 'succeeded' ? str(answer['transId']) ?? str(answer['tranid']) : undefined,
    ...(status === 'failed' ? { failure: { code: 'declined' as const, message: str(answer['errorText']) ?? str(answer['result'])!, ...(str(answer['authRespCode']) ? { providerCode: str(answer['authRespCode'])! } : {}) } } : {}),
    raw: answer,
  };
}

async function retrieve(id: string, context: ConnectorContext): Promise<ProviderPayment> {
  const { minor, trackId } = parts(id) ?? (() => { throw context.fail(undefined, 'made no such id', { code: 'not_found' }); })();
  const answer = await call(context, 'tranportal', { action: ACTION.ask, amt: toDecimal(minor, 'SAR'), trackId, transId: trackId, udf5: 'TrackID' }, false);
  // A different payment under our number would be worse than no answer.
  if ((str(answer['trackId']) ?? str(answer['trackid'])) !== trackId) throw context.fail(undefined, 'answered about another payment');
  return toPayment(answer, id);
}

const connector: Connector = {
  id: 'alrajhi',
  name: 'Al Rajhi Bank (neoleap)',
  credentials: [
    { name: 'tranportalPassword', description: 'Tranportal password', required: true, primary: true },
    { name: 'tranportalId', description: 'Tranportal id', required: true, secret: false },
    { name: 'resourceKey', description: 'Terminal resource key, 32 characters. Encrypts what is sent', required: true },
    { name: 'webhookSecret', description: 'A secret of your own, added to the notification address you give the bank: …/alrajhi?token=…' },
  ],
  checkCredentials: ({ resourceKey = '' }) => (Buffer.byteLength(resourceKey) === 32 ? undefined : 'resourceKey must be 32 characters'),
  capabilities: {
    checkout: 'redirect', countries: ['SA'], currencies: ['SAR'], paymentMethods: ['card', 'visa', 'mastercard', 'mada', 'apple_pay'], reportsRefunds: false,
    webhook: { verification: 'shared_secret_and_confirmed', registration: 'dashboard', answer: [{ status: '1' }] },
  },
  requires: ['returnUrl'],

  async create(request, context) {
    const trackId = `${request.reference}-${randomBytes(4).toString('hex')}`;
    const answer = await call(context, 'hosted', { action: ACTION.sell, amt: toDecimal(request.amount, 'SAR'), trackId, langid: request.locale === 'ar' ? 'ar' : 'en' }, true, { responseURL: request.returnUrl, errorURL: request.cancelUrl ?? request.returnUrl });
    // `<payment id>:<address of the page>`
    const [, page, url] = /^(\w+):(https:\/\/\S+)$/.exec(str(answer['result']) ?? '') ?? [];
    if (!page) throw context.fail(undefined, 'accepted the payment but returned no payment page', { code: 'ambiguous_outcome' });
    return {
      id: `${request.amount}.${trackId}`, status: 'requires_action', amount: request.amount, currency: 'SAR', reference: request.reference,
      nextAction: { type: 'redirect', url: `${url}?PaymentID=${encodeURIComponent(page)}` }, raw: { paymentId: page },
    };
  },

  retrieve,

  async refund({ id, amount, payment, idempotencyKey }, context) {
    const trackId = `R-${randomBytes(8).toString('hex')}`;
    const answer = await call(context, 'tranportal', { action: ACTION.refund, amt: toDecimal(amount, 'SAR'), trackId, transId: id }, true);
    const status = statusOf(answer);
    if (status === 'failed') throw context.fail(undefined, str(answer['errorText']) ?? 'refused the refund', { code: 'declined' });
    return { id: str(answer['transId']) ?? idempotencyKey, status: status === 'succeeded' ? 'succeeded' : status === 'processing' ? 'pending' : 'unknown', amount, currency: payment.currency ?? 'SAR', raw: answer };
  },

  async verifyWebhook({ body, query }, context) {
    // The bank's notification carries no signature, so it only says which payment to ask about.
    if (!sameSecret(query.get('token') ?? undefined, webhookSecret(context.credentials['webhookSecret'], 'webhookSecret'))) rejectWebhook('The token in the address does not match');
    let details: Json = {};
    try {
      const notice = obj(only(JSON.parse(body)));
      const inner = notice['payLoad'] ?? notice['payload'];
      details = str(notice['trandata']) ? open(context, str(notice['trandata'])!) : obj(only(typeof inner === 'string' ? JSON.parse(inner) : inner));
    } catch { /* No details: refused below. */ }
    const trackId = str(details['trackId']) ?? str(details['trackid']);
    const minor = fromDecimal(details['amt'], 'SAR');
    if (!isObject(details) || !trackId || minor === undefined) rejectWebhook('The notification names no payment');
    const payment = await retrieve(`${minor}.${trackId}`, context);
    return { id: `${trackId}:${payment.status}`, payment, raw: details };
  },
};

export default connector;
