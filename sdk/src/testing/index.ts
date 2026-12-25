import { Payments, isPaid, operationsOf, type Credentials, type PaymentsOptions } from '../client.ts';
import { PaymentError } from '../errors.ts';
import { isKnownCurrency } from '../money.ts';
import type { Connector, CreatePaymentRequest, Operation, PaymentStatus, WebhookEventType, WebhookInput } from '../types.ts';

export { signMockWebhook } from '../connectors/mock.ts';
export { simulatorFetch, startSimulator, type Simulator, type SimulatorOptions } from './simulator.ts';
export { World, type Entry, type Fault, type FaultKind, type PaymentView, type Settlement, type WebhookTarget, type WorldOptions } from './world.ts';
export { testCards, type Outcome, type TestCard } from './cards.ts';
export { runSandbox } from './sandbox.ts';

/** `json` can be a function, for a provider that repeats part of the question. */
export interface FakeReply { status?: number; json?: unknown; text?: string; headers?: Record<string, string>; error?: 'timeout' | 'refused' | 'reset' }
export interface FakeCall { method: string; url: string; headers: Record<string, string>; body: string; json: any; form: Record<string, string> }

/** A `fetch` that gives prepared replies in order and records what was sent. The last reply repeats. */
export function fakeFetch(...replies: FakeReply[]): typeof fetch & { calls: FakeCall[] } {
  const calls: FakeCall[] = [];
  const fake = async (url: string | URL | Request, init: RequestInit = {}) => {
    const body = typeof init.body === 'string' ? init.body : '';
    let json: unknown;
    try { json = JSON.parse(body); } catch { json = undefined; }
    const call: FakeCall = { method: init.method ?? 'GET', url: String(url), headers: init.headers as Record<string, string>, body, json, form: Object.fromEntries(new URLSearchParams(body)) };
    calls.push(call);
    const reply = replies[Math.min(calls.length - 1, replies.length - 1)];
    if (!reply) throw new Error(`fakeFetch: nothing prepared for ${init.method} ${String(url)}`);
    if (reply.error === 'timeout') throw new DOMException('timed out', 'TimeoutError');
    if (reply.error) throw Object.assign(new TypeError('fetch failed'), { cause: { code: reply.error === 'refused' ? 'ECONNREFUSED' : 'ECONNRESET' } });
    const status = reply.status ?? 200;
    return new Response(status === 204 ? null : reply.text ?? JSON.stringify((typeof reply.json === 'function' ? (reply.json as (call: FakeCall) => unknown)(call) : reply.json) ?? {}), { status, headers: reply.headers ?? {} });
  };
  return Object.assign(fake as typeof fetch, { calls });
}

export interface ConformanceFixture {
  connector: Connector;
  credentials: Credentials;
  /** A request this provider accepts, with nothing optional left out that it needs. */
  request: CreatePaymentRequest;
  /** What the provider answers when the payment is created. Empty when creating calls nobody. */
  created: FakeReply[];
  /** False for a connector that never calls anyone. */
  network?: false;
  /** What it answers when that payment is retrieved, by the status it should be read as. */
  retrieved: Partial<Record<PaymentStatus, FakeReply[]>> & { succeeded: FakeReply[] };
  /** The answer to the refund call itself, for the full amount. */
  refunded?: FakeReply[];
  webhook?: {
    genuine: (credentials: Credentials) => WebhookInput;
    /** Replies the connector needs while verifying, when it asks the provider to confirm. */
    replies?: FakeReply[];
    type: WebhookEventType;
    /** The credential that verification depends on. */
    secret: string;
    /** Bodies that must be refused with the genuine headers, each with one signed value changed. */
    tampered: (body: string) => string[];
    /** True when the proof is in the body or the URL, so a request without headers is still genuine. */
    proofOutsideHeaders?: boolean;
  };
}

export interface ConformanceCase { name: string; run: () => Promise<void> }

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function caught(work: Promise<unknown>): Promise<PaymentError> {
  try {
    await work;
  } catch (error) {
    check(error instanceof PaymentError, `threw ${String(error)} instead of a PaymentError`);
    return error;
  }
  throw new Error('succeeded where it should have failed');
}

/** The rules every connector keeps, as named cases for any test runner. */
export function conformanceCases(fixture: ConformanceFixture): ConformanceCase[] {
  const { connector, credentials, request, webhook } = fixture;
  const { capabilities } = connector;
  const operations = operationsOf(connector);
  const offline = fixture.created.length === 0;
  const repeatsCreate = capabilities.idempotent?.includes('create') ?? false;

  const client = (fetcher: typeof fetch, options: Partial<PaymentsOptions> = {}) =>
    new Payments({ provider: connector.id, credentials, connectors: [connector], fetch: fetcher, sleep: async () => {}, ...options });
  const secrets = connector.credentials.filter((field) => field.secret !== false).map((field) => credentials[field.name]).filter((value) => value !== undefined);
  const leaks = (value: unknown) => secrets.some((secret) => JSON.stringify(value)?.includes(secret));
  const create = async (fetcher = fakeFetch(...fixture.created)) => client(fetcher).create(request);
  const cases: ConformanceCase[] = [];
  const add = (name: string, run: () => Promise<void>) => cases.push({ name, run });

  add('declares capabilities that match what it implements', async () => {
    check(/^[a-z][a-z0-9-]*$/.test(connector.id), 'id must be lower-case letters, digits and dashes');
    check(connector.id === 'mock' || connector.credentials.filter((field) => field.primary).length === 1, 'exactly one credential must be primary');
    check(capabilities.currencies.length > 0 && capabilities.currencies.every(isKnownCurrency), 'every currency needs a known number of decimals');
    check(capabilities.countries.every((country) => /^[A-Z]{2}$/.test(country)), 'countries must be alpha-2 codes');
    const needs: [unknown, Operation][] = [[capabilities.authorize, 'capture'], [capabilities.authorize, 'void'], [capabilities.partialCapture, 'capture'], [capabilities.partialRefund, 'refund'], [capabilities.saveCard, 'chargeSavedCard']];
    for (const [claimed, operation] of needs) check(!claimed || operations.includes(operation), `claims a capability that needs ${operation}, which is not implemented`);
    for (const operation of capabilities.idempotent ?? []) check(operations.includes(operation), `claims ${operation} is idempotent but does not implement it`);
    for (const method of capabilities.offersOnly ?? []) check(capabilities.paymentMethods.includes(method), `can offer only ${method} but does not accept it`);
  });

  add('creates a payment the customer can act on', async () => {
    const fetcher = fakeFetch(...fixture.created);
    const payment = await create(fetcher);
    check(payment.status === 'requires_action', `status is ${payment.status}`);
    check(payment.nextAction?.type === capabilities.checkout, `nextAction is ${payment.nextAction?.type}, capabilities say ${capabilities.checkout}`);
    check(payment.id.startsWith(`${connector.id}:`), 'the id has no provider prefix');
    check(payment.amount === request.amount && payment.currency === request.currency && payment.reference === request.reference, 'amount, currency or reference changed');
    check(!leaks(payment), 'the payment contains a credential');
    for (const call of fetcher.calls) check(call.url.startsWith('https://'), `called ${call.url} without TLS`);
    if (offline) check(fetcher.calls.length === 0, 'called the provider though it says it does not');
  });

  for (const [status, replies] of Object.entries(fixture.retrieved)) {
    add(`reads a payment as ${status}`, async () => {
      const { id } = await create();
      const payment = await client(fakeFetch(...replies)).retrieve(id);
      check(payment.status === status, `read as ${payment.status}`);
      check(payment.id === id, `the id changed from ${id} to ${payment.id}`);
      check(isPaid(payment, request) === (status === 'succeeded'), `isPaid is wrong for ${payment.amount} ${payment.currency}`);
      if (status === 'succeeded') check(payment.transactionId !== undefined && payment.reference === request.reference, 'a paid payment needs a transactionId and your reference');
      if (status === 'failed') check(payment.failure?.message, 'a failed payment needs a failure');
      check(!Object.keys(payment).includes('raw'), 'raw must not be enumerable');
    });
  }

  if (!offline) {
    add('treats no answer to create as ambiguous and never tries another provider', async () => {
      for (const reply of [{ error: 'timeout' }, { error: 'reset' }, { status: 503, text: 'busy' }, { text: '<html>' }] as FakeReply[]) {
        const fetcher = fakeFetch(...fixture.created.slice(0, -1), reply);
        const backup: Connector = { ...connector, id: 'backup', findByReference: undefined as never, create: async () => { throw new Error('the backup provider was used'); } };
        const payments = new Payments({
          providers: { [connector.id]: { credentials }, backup: { credentials } }, connectors: [connector, backup], fetch: fetcher, sleep: async () => {},
        });
        const error = await caught(payments.create(request));
        check(error.code === 'ambiguous_outcome' && error.outcome === 'unknown', `${JSON.stringify(reply)} gave ${error.code}`);
        const creates = fetcher.calls.filter((call) => call.url === fetcher.calls[0]?.url).length;
        check(creates === (repeatsCreate ? 3 : 1), `sent the payment ${creates} times`);
      }
    });

    add('fails over when the provider was never reached', async () => {
      const backup: Connector = { ...connector, id: 'backup', create: async (r) => ({ id: 'b1', status: 'requires_action', amount: r.amount, currency: r.currency, raw: {} }) };
      const payments = new Payments({
        providers: { [connector.id]: { credentials }, backup: { credentials } }, connectors: [connector, backup], fetch: fakeFetch({ error: 'refused' }), sleep: async () => {},
      });
      const payment = await payments.create(request);
      check(payment.provider === 'backup', `used ${payment.provider}`);
    });

    add('reports refused credentials without printing them', async () => {
      const error = await caught(create(fakeFetch({ status: 401, json: { message: `bad key ${secrets.join(' ')}` } })));
      check(error.code === 'authentication_error', `gave ${error.code}`);
      check(!leaks(error) && !leaks({ message: error.message, stack: error.stack }), 'the error contains a credential');
    });
  }

  if (fixture.network !== false) add('retries a status check, then reports the provider as unavailable', async () => {
    const { id } = await create();
    const fetcher = fakeFetch({ status: 500 });
    const error = await caught(client(fetcher).retrieve(id));
    check(error.code === 'provider_unavailable' && error.retryable, `gave ${error.code}`);
    check(fetcher.calls.length === 3, `asked ${fetcher.calls.length} times`);
  });

  if (fixture.refunded) {
    const { refunded } = fixture;
    add('refunds a paid payment in full', async () => {
      const { id } = await create();
      const refund = await client(fakeFetch(...fixture.retrieved.succeeded, ...refunded)).refund({ paymentId: id, idempotencyKey: 'refund-1' });
      check(['succeeded', 'pending'].includes(refund.status), `status is ${refund.status}`);
      check(refund.id.startsWith(`${connector.id}:`) && refund.paymentId === id, 'the refund has the wrong ids');
      check(refund.amount === request.amount, `refunded ${refund.amount}`);
    });
    add('never repeats a refund that may have happened', async () => {
      const { id } = await create();
      const fetcher = fakeFetch(...fixture.retrieved.succeeded, ...refunded.slice(0, -1), { error: 'timeout' });
      const payments = client(fetcher);
      const error = await caught(payments.refund({ paymentId: id, idempotencyKey: 'refund-2' }));
      check(error.code === 'ambiguous_outcome', `gave ${error.code}`);
      const sent = fetcher.calls.length;
      const again = await caught(payments.refund({ paymentId: id, idempotencyKey: 'refund-2' }));
      check(again.code === 'ambiguous_outcome' && fetcher.calls.length === sent, 'a second try with the same key reached the provider');
    });
    add('refuses to refund more than was paid', async () => {
      const { id } = await create();
      const fetcher = fakeFetch(...fixture.retrieved.succeeded);
      const error = await caught(client(fetcher).refund({ paymentId: id, amount: request.amount + 1 }));
      check(error.code === 'invalid_request', `gave ${error.code}`);
      check(fetcher.calls.length === fixture.retrieved.succeeded.length, 'the refund was sent');
    });
  }

  if (webhook) {
    const verify = (input: WebhookInput, given = credentials) => client(fakeFetch(...(webhook.replies ?? [{ status: 500 }])), { credentials: given }).webhooks.verify(input);
    add('accepts a genuine webhook', async () => {
      const event = await verify(webhook.genuine(credentials));
      check(event.type === webhook.type, `type is ${event.type}`);
      check(event.id !== '' && !event.id.includes('undefined'), `event id is "${event.id}"`);
      if (event.payment) check(event.payment.reference === request.reference, `reference is ${event.payment.reference}`);
    });
    add('refuses a webhook that is tampered with, unsigned or signed with another key', async () => {
      const { body, headers, url } = webhook.genuine(credentials);
      const rest = { headers, ...(url ? { url } : {}) };
      const forged: WebhookInput[] = [
        { body: '{}', headers: {} }, { body: 'not json', ...rest }, webhook.genuine({ ...credentials, [webhook.secret]: 'f'.repeat(64) }),
        ...webhook.tampered(String(body)).map((changed) => ({ body: changed, ...rest })),
        ...(webhook.proofOutsideHeaders ? [] : [{ body, headers: {} }]),
      ];
      for (const input of forged) {
        check(input.body !== body || input.headers !== headers, 'a forged webhook is the same as the genuine one');
        const error = await caught(verify(input));
        check(error.code === 'invalid_webhook', `gave ${error.code} for ${String(input.body).slice(0, 60)}`);
      }
    });
    add('does not take your reference from an unsigned part of the webhook', async () => {
      // Otherwise a customer who paid once could send the same webhook for another order of the same amount.
      const { body, headers, url } = webhook.genuine(credentials);
      const text = String(body);
      if (!text.includes(request.reference)) return;
      const changed = text.replaceAll(request.reference, `${request.reference}-other`);
      const event = await verify({ body: changed, headers, ...(url ? { url } : {}) }).catch((error: unknown) => { if (error instanceof PaymentError) return undefined; throw error; });
      check(!event?.payment || event.payment.reference === request.reference, 'believed a reference that the signature does not cover: read the payment from the provider first');
    });
    add('refuses to verify a webhook without its secret', async () => {
      const without = { ...credentials, [webhook.secret]: undefined };
      const error = await caught(verify(webhook.genuine(credentials), without));
      check(error.code === 'configuration_error', `gave ${error.code}`);
    });
  }
  return cases;
}
