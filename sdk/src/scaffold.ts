const pascal = (id: string) => id.replace(/(^|-)(\w)/g, (_match, _dash, letter: string) => letter.toUpperCase());

/** A connector and its conformance fixture, for a made-up API. It passes as written; replace it piece by piece. */
export function scaffoldConnector(id: string, inRepository: boolean): { connector: string; test: string } {
  if (!/^[a-z][a-z0-9-]*$/.test(id)) throw new Error('The id must be lower-case letters, digits and dashes, starting with a letter');
  const from = inRepository
    ? { helpers: `import { compact, hmacHex, obj, parseWebhookJson, rejectWebhook, sameSecret, str, upper, webhookSecret, type Json } from '../util.ts';\nimport { minorInteger } from '../money.ts';\nimport type { Connector, ConnectorContext, PaymentStatus, ProviderPayment } from '../types.ts';`, connector: `../../src/connectors/${id}.ts`, testing: '../../src/testing/index.ts' }
    : { helpers: `import {\n  compact, hmacHex, minorInteger, obj, parseWebhookJson, rejectWebhook, sameSecret, str, upper, webhookSecret,\n  type Connector, type ConnectorContext, type PaymentStatus, type ProviderPayment,\n} from 'bridrail-fintech/connector';\n\ntype Json = Record<string, any>;`, connector: `./${id}.ts`, testing: 'bridrail-fintech/testing' };

  const connector = `${from.helpers}

// TODO: replace this made-up API with ${pascal(id)}'s. Link its documentation here, and name any code you
// adapted together with its licence.

const HOSTS = { sandbox: 'https://sandbox.${id}.example', production: 'https://api.${id}.example' };

// List every status the provider documents. Anything missing is read as "unknown", which is safe.
const STATUS: Record<string, PaymentStatus> = {
  open: 'requires_action', processing: 'processing', paid: 'succeeded', failed: 'failed', expired: 'expired', refunded: 'refunded',
};

async function call(context: ConnectorContext, path: string, json?: Json) {
  const response = await context.http({
    url: HOSTS[context.environment] + path,
    mutation: json !== undefined, // makes a lost answer "ambiguous" instead of "try again"
    ...(json ? { json } : {}),
    headers: { authorization: \`Bearer \${context.credentials['secretKey']}\` },
  });
  if (!response.ok) throw context.fail(response, str(response.body['message']) ?? 'request refused', { providerCode: str(response.body['code']) });
  return response.body;
}

function toPayment(payment: Json): ProviderPayment {
  const status = STATUS[str(payment['status']) ?? ''] ?? 'unknown';
  const id = str(payment['id']) ?? '';
  const url = str(payment['checkout_url']);
  return {
    id,
    transactionId: status === 'succeeded' || status === 'refunded' ? id : undefined,
    status,
    amount: minorInteger(payment['amount']), // use fromDecimal() for an API that takes "150.00"
    currency: upper(payment['currency']),
    reference: str(payment['order_id']),
    ...(status === 'requires_action' && url ? { nextAction: { type: 'redirect' as const, url } } : {}),
    ...(status === 'failed' ? { failure: { code: 'declined' as const, message: str(payment['message']) ?? 'The payment failed' } } : {}),
    raw: payment,
  };
}

const connector: Connector = {
  id: '${id}',
  name: '${pascal(id)}',
  credentials: [
    { name: 'secretKey', description: 'Secret key', required: true, primary: true },
    { name: 'webhookSecret', description: 'Webhook signing secret' },
  ],
  capabilities: {
    checkout: 'redirect',
    countries: ['SA'],
    currencies: ['SAR'],
    paymentMethods: ['card'],
    partialRefund: true,
    webhook: { verification: 'signature', registration: 'dashboard' },
  },
  requires: ['returnUrl'],

  async create(request, context) {
    return toPayment(await call(context, '/payments', compact({
      amount: request.amount, currency: request.currency, order_id: request.reference, description: request.description, return_url: request.returnUrl,
    })));
  },

  retrieve: async (id, context) => toPayment(await call(context, \`/payments/\${encodeURIComponent(id)}\`)),

  async refund({ id, amount, currency }, context) {
    const refund = await call(context, \`/payments/\${encodeURIComponent(id)}/refunds\`, { amount });
    return { id: str(refund['id']) ?? '', status: refund['status'] === 'refunded' ? 'succeeded' : 'pending', amount, currency, raw: refund };
  },

  async verifyWebhook({ body, header }, context) {
    const secret = webhookSecret(context.credentials['webhookSecret'], 'webhookSecret');
    if (!sameSecret(header('x-signature')?.toLowerCase(), hmacHex('sha256', secret, body))) rejectWebhook();
    const event = parseWebhookJson(body);
    return { id: str(event['id']) ?? '', payment: toPayment(obj(event['data'])), raw: event };
  },
};

export default connector;
`;

  const fixture = `{
  connector,
  credentials: { secretKey: 'test-secret-key', webhookSecret: 'test-webhook-secret' },
  request: { amount: 15000, currency: 'SAR', reference: 'order-123', returnUrl: 'https://shop.example/return' },
  created: [{ json: payment('open') }],
  retrieved: { succeeded: [{ json: payment('paid') }], failed: [{ json: payment('failed') }], unknown: [{ json: payment('brand_new_status') }] },
  refunded: [{ json: { id: 're_1', status: 'refunded' } }],
  webhook: {
    genuine: ({ webhookSecret }) => {
      const body = JSON.stringify({ id: 'evt_1', data: payment('paid') });
      return { body, headers: { 'x-signature': createHmac('sha256', webhookSecret!).update(body).digest('hex') } };
    },
    type: 'payment.succeeded',
    secret: 'webhookSecret',
    tampered: (body) => [body.replace('15000', '1')],
  },
}`;
  const payment = `// Copy these from the provider's documentation or sandbox, with every real id and key removed.
const payment = (status: string) => ({ id: 'pay_1', status, amount: 15000, currency: 'SAR', order_id: 'order-123', checkout_url: 'https://pay.${id}.example/pay_1' });
`;
  const test = inRepository
    ? `import { createHmac } from 'node:crypto';
import connector from '${from.connector}';
import type { ConformanceFixture } from '${from.testing}';

${payment}
const fixture: ConformanceFixture = ${fixture};

export default fixture;
`
    : `import { createHmac } from 'node:crypto';
import { describe, it } from 'node:test';
import { conformanceCases, type ConformanceFixture } from '${from.testing}';
import connector from '${from.connector}';

${payment}
const fixture: ConformanceFixture = ${fixture};

describe('${pascal(id)} conformance', () => {
  for (const { name, run } of conformanceCases(fixture)) it(name, run);
});
`;
  return { connector, test };
}
