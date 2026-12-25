import { randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import { PaymentError, type PaymentErrorCode } from './errors.ts';
import { HealthTracker, type HealthOptions, type ProviderHealth } from './health.ts';
import { sendHttp, type HttpRequest, type HttpResponse } from './http.ts';
import { MemoryIdempotencyStore, runOnce, type IdempotencyStore } from './idempotency.ts';
import { currencyDigits } from './money.ts';
import { isPaid } from './paid.ts';
import { canBeReturned, Refunds, totals, withRefunds, type RefundBook } from './refunds.ts';
import { connectorLoaders, requiredVariables } from './registry.ts';
import { estimateFee, missingFields, planRoute, whyNot, type RoutePlan, type RoutingConfig } from './router.ts';
import type {
  CardFields,
  AmountRequest, ChargeSavedCardRequest, Connector, ConnectorContext, CreatePaymentRequest, Environment, Operation, Payment,
  PaymentStatus, ProviderPayment, ProviderRefund, RawWebhook, Refund, RefundRequest, ResolvedAmountRequest, TraceEvent,
  WebhookEvent, WebhookEventType, WebhookInput,
} from './types.ts';
import { canonicalJson, declineReason, holdsCardNumber, isCardNumber, isObject, isPlaceholder, scrub, sha256Hex } from './util.ts';

export { isPaid };

export type Credentials = Record<string, string | undefined>;

export interface PaymentsOptions {
  /**
   * The one provider to use. For several, use `providers`. With neither, the environment decides: the
   * providers named in `PAYMENT_PROVIDER`, or every one whose credentials are set.
   */
  provider?: string | undefined;
  /** The provider's credentials. `apiKey` stands for its main secret, whatever it calls it. */
  credentials?: Credentials;
  /** Several providers, by id. The order is the default priority. */
  providers?: Record<string, { credentials?: Credentials }>;
  /** Defaults to `PAYMENT_ENVIRONMENT`, then to `sandbox`, so that taking real money is always something you asked for. */
  environment?: Environment;
  routing?: RoutingConfig;
  /** Filled into every `create` that does not set them. `PAYMENT_RETURN_URL` and `PAYMENT_WEBHOOK_URL` do the same. */
  defaults?: Partial<Pick<CreatePaymentRequest, 'returnUrl' | 'cancelUrl' | 'webhookUrl' | 'locale' | 'country'>>;
  /** Connectors of your own. One with the id of a built-in connector replaces it. */
  connectors?: Connector[];
  /**
   * Holds idempotency keys, handled webhook ids and what was refunded. In this process's memory unless you pass one that
   * lasts, such as `new FileStore('.bridrail')` from `bridrail-fintech/store`. In production the memory is warned about.
   */
  store?: IdempotencyStore;
  /** How long a finished request is remembered: a day, unless you say so. One whose outcome is unknown: at least 30 days. */
  idempotencyTtlMs?: number;
  /** For each HTTP request. Once this much time has passed in a call, nothing is tried again. */
  timeoutMs?: number;
  /** Extra tries, and only when a repeat cannot charge twice. */
  maxRetries?: number;
  health?: HealthOptions;
  onTrace?: (event: TraceEvent) => void;
  fetch?: typeof fetch;
  /** For tests. */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** Narrows one call, for a caller that may not use every configured provider. */
export interface Scope {
  providers?: readonly string[] | undefined;
}

export interface Simulation {
  /** True when `create` would send this payment. */
  accepted: boolean;
  environment: Environment;
  provider?: string;
  checkout?: 'redirect' | 'form' | 'widget';
  route: RoutePlan;
  fees: { provider: string; amount: number; currency: string }[];
  feesNote: string;
  /**
   * The request that would make the payment, without headers or secrets. Absent when creating one sends nothing. A login
   * before it is not shown, and a body that is encrypted on its way is shown as it was before.
   */
  wouldSend?: { method: string; url: string; body: unknown };
  /** What is left to do once the customer has paid. */
  afterCheckout?: string;
  /** What the library does if the provider does not answer. */
  ifNoAnswer?: string;
  problem?: Record<string, unknown>;
}

/** Lets the engine look at a payment, and refuse it, before anything is said about it. */
type Look = (payment: Payment) => void;

interface Configured {
  connector: Connector;
  credentials: Readonly<Record<string, string>>;
}

const WEBHOOK_LEASE_MS = 5 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 20_000;

const RAW_CARD_FIELD = /^(card_?number|pan|cvv2?|cvc2?|card_?verification.*|security_?code|track_?[12]|pin)$/i;

export class Payments {
  readonly environment: Environment;
  readonly webhooks: {
    /** Checks that a webhook is genuine and returns it in the shared form. Safe to call twice. */
    verify: (input: WebhookInput) => Promise<WebhookEvent>;
    /**
     * Verifies, then runs `handler` once per event. If the handler throws, the event is forgotten so
     * that the provider's next delivery is handled. A handler has five minutes: after that another
     * delivery may start, so hand long work to a queue.
     */
    handle: (input: WebhookInput, handler: (event: WebhookEvent) => unknown) => Promise<{ event: WebhookEvent; duplicate: boolean }>;
  };

  readonly #options: PaymentsOptions;
  readonly #settings: Record<string, { credentials?: Credentials }>;
  readonly #genericKeyOwner: string | undefined;
  readonly #defaults: PaymentsOptions['defaults'];
  readonly #secrets = new Set<string>();
  readonly #store: IdempotencyStore;
  readonly #refunds: Refunds;
  /** Whether real money still has to be warned about: what is known is lost with this process. */
  #forgetful: boolean;
  readonly #ttlMs: number;
  readonly #health: HealthTracker;
  readonly #now: () => number;
  readonly #loading = new Map<string, Promise<Configured>>();

  constructor(options: PaymentsOptions = {}) {
    if (options.provider && options.providers) {
      throw new PaymentError('configuration_error', 'Set either "provider" or "providers", not both');
    }
    const named = options.provider || options.providers ? [] : (process.env['PAYMENT_PROVIDER'] ?? '').split(',').map((id) => id.trim()).filter(Boolean);
    const settings = options.providers ?? (options.provider ? { [options.provider]: { credentials: options.credentials ?? {} } } : providersFromEnvironment(named));
    // An explicit `providers: {}` is a client that can only answer questions about configuration.
    if (Object.keys(settings).length === 0 && options.providers === undefined) {
      throw new PaymentError('configuration_error', 'No payment provider is configured. Set the credentials of one, such as MOYASAR_SECRET_KEY, or PAYMENT_PROVIDER=mock to try it offline');
    }
    for (const id of Object.keys(settings)) {
      if (!Object.hasOwn(connectorLoaders, id) && !options.connectors?.some((connector) => connector.id === id)) {
        throw new PaymentError('configuration_error', `Unknown payment provider "${id}". Available: ${Object.keys(connectorLoaders).join(', ')}`);
      }
    }
    const environment = options.environment ?? ((process.env['PAYMENT_ENVIRONMENT'] || 'sandbox') as Environment);
    if (environment !== 'sandbox' && environment !== 'production') {
      throw new PaymentError('configuration_error', 'environment must be "sandbox" or "production"');
    }
    this.environment = environment;
    this.#options = named.length > 0 ? { ...options, routing: { providers: named, ...options.routing } } : options;
    this.#genericKeyOwner = Object.keys(settings).length === 1 ? Object.keys(settings)[0] : named.length === 1 ? named[0] : undefined;
    this.#settings = settings;
    this.#now = options.now ?? Date.now;
    this.#store = options.store ?? new MemoryIdempotencyStore({ now: this.#now });
    this.#refunds = new Refunds(this.#store);
    this.#forgetful = options.store === undefined && environment === 'production';
    this.#ttlMs = options.idempotencyTtlMs ?? 24 * 60 * 60 * 1000;
    this.#defaults = defined({ returnUrl: process.env['PAYMENT_RETURN_URL'] || undefined, webhookUrl: process.env['PAYMENT_WEBHOOK_URL'] || undefined, ...options.defaults });
    this.#health = new HealthTracker(options.health ?? {}, this.#now);
    this.webhooks = { verify: (input) => this.#verifyWebhook(input), handle: (input, handler) => this.#handleWebhook(input, handler) };
  }

  /** Creates a payment with the best provider for it, or with `request.provider`. */
  async create(input: CreatePaymentRequest, scope: Scope = {}): Promise<Payment> {
    const request = this.#validate(input);
    const { idempotencyKey, ...fingerprinted } = request;
    return this.#once('create', idempotencyKey, fingerprinted, async () => {
      const plan = await this.#plan(request, scope);
      if (plan.candidates.length === 0) throw await this.#noRoute(request, plan);
      // One key for the whole call, so a provider that supports it ignores our own retries.
      const resolved = { ...request, capture: request.capture !== false, idempotencyKey: idempotencyKey ?? randomUUID() };
      const attempts = [...plan.excluded];
      let tried = 0;

      for (const [index, provider] of plan.candidates.entries()) {
        try {
          const slot = this.#health.claim(provider);
          // It was free when this was planned. By now another payment is trying it out, or found it still down.
          if (slot === 'no') throw new PaymentError('provider_unavailable', `${provider} is failing and has been paused by its circuit breaker`, { provider, operation: 'create' });
          const payment = await this.#call(provider, 'create', (connector, context) => connector.create(addressed(resolved, provider), context), request.reference, slot === 'test');
          return this.#payment(provider, { ...payment, reference: payment.reference ?? request.reference });
        } catch (error) {
          if (!(error instanceof PaymentError)) throw error;
          if (error.outcome === 'unknown') {
            const found = await this.#settle(provider, request);
            if (found) return found;
            // Nothing found now does not prove nothing will appear, so never move on to another provider.
            throw error;
          }
          attempts.push({ provider, reason: error.message });
          tried += 1;
          const canMoveOn = error.retryable && this.#options.routing?.failover !== false && index < plan.candidates.length - 1;
          if (canMoveOn) continue;
          if (tried === 1) throw error;
          throw new PaymentError(error.code, `${tried} providers could not create the payment. Last: ${error.message}`, { ...error, attempts, cause: error });
        }
      }
      throw new PaymentError('no_route', 'No provider could create the payment', { attempts });
    });
  }

  /** What `create` would do with this request, and why. Contacts nobody. */
  async route(input: CreatePaymentRequest, scope: Scope = {}): Promise<RoutePlan> {
    return this.#plan(this.#validate(input), scope);
  }

  async #plan(request: CreatePaymentRequest, scope: Scope): Promise<RoutePlan> {
    const ids = request.provider ? [request.provider] : Object.keys(this.#settings);
    const connectors = new Map<string, Configured>();
    for (const id of ids) connectors.set(id, await this.#configured(id));
    const plan = planRoute(request, {
      connectors,
      environment: this.environment,
      config: request.provider ? {} : this.#options.routing ?? {},
      isAvailable: (id) => this.#health.isAvailable(id),
      latencyMs: (id) => this.#health.latencyMs(id),
    });
    if (!scope.providers) return plan;
    const allowed = (id: string) => scope.providers!.includes(id);
    return { ...plan, candidates: plan.candidates.filter(allowed), excluded: [...plan.excluded, ...plan.candidates.filter((id) => !allowed(id)).map((provider) => ({ provider, reason: 'is not allowed for this caller' }))] };
  }

  /**
   * Everything `create` would do with this request, up to the first byte sent: validation, routing, fees
   * and the provider request itself. Contacts nobody and changes nothing.
   */
  async simulate(input: CreatePaymentRequest, scope: Scope = {}): Promise<Simulation> {
    const base = { environment: this.environment, fees: [], feesNote: 'No fees are configured. Add the rates from your contracts to routing.fees; this library does not guess them.' };
    let route: RoutePlan = { candidates: [], excluded: [], rule: undefined, strategy: 'priority' };
    try {
      const request = this.#validate(input);
      route = await this.#plan(request, scope);
      const provider = route.candidates[0];
      if (provider === undefined) throw await this.#noRoute(request, route);
      const { connector, credentials } = await this.#configured(provider);
      const { capabilities } = connector;
      const fees = route.candidates.flatMap((id) => {
        const amount = estimateFee(request.amount, this.#options.routing?.fees?.[id]);
        return amount === undefined ? [] : [{ provider: id, amount, currency: request.currency }];
      });
      // The connector runs for real, with a transport that notes the request that would make the payment and stops there.
      // A request that changes nothing, such as a login, is answered with made-up words so that the connector goes on.
      let wouldSend: Simulation['wouldSend'];
      const stop = new Error('simulated');
      const context = { ...this.#context(connector, credentials, 'create'), http: async (sent: HttpRequest): Promise<HttpResponse> => {
        const body = sent.shown ?? (typeof sent.json === 'string' ? JSON.parse(sent.json) as unknown : sent.json ?? sent.form);
        wouldSend = { method: sent.method ?? (body === undefined ? 'GET' : 'POST'), url: sent.url, body };
        if (sent.mutation) throw stop;
        return { status: 200, ok: true, body: new Proxy({}, { get: (_, name) => (typeof name === 'string' ? 'simulated' : undefined) }) };
      } };
      await connector.create(addressed({ ...request, capture: request.capture !== false, idempotencyKey: request.idempotencyKey ?? 'simulated' }, provider), context).catch((error: unknown) => {
        // An outage or a lost answer cannot be known beforehand. Only the mock provider pretends to. And a connector that
        // could not go on with a made-up answer has shown how far it comes.
        const outage = error instanceof PaymentError && (error.outcome === 'unknown' || error.retryable);
        if (error !== stop && !outage && !wouldSend) throw error;
      });
      return this.redact({
        ...base, accepted: true, provider, checkout: capabilities.checkout, route, fees,
        feesNote: fees.length > 0 ? 'From the rates in your own configuration. VAT and settlement fees are not included.' : base.feesNote,
        ...(wouldSend ? { wouldSend } : {}),
        afterCheckout: capabilities.needsCapture || request.capture === false ? 'The payment ends as "authorized": the money is reserved, not taken. Capture it, or void it.' : 'The payment ends as "succeeded" once the money is taken. Ask for it: the customer coming back proves nothing.',
        ifNoAnswer: !wouldSend ? 'This provider is not contacted when a payment is created.'
          : capabilities.idempotent?.includes('create') ? 'The same request is sent again with the same key, which the provider recognises: a few times after a quick failure, and once more after a timeout. Without an answer to those, the call fails with ambiguous_outcome. No other provider is tried.'
            : connector.findByReference ? 'The provider is asked for a payment with this reference. One that was paid, or that the customer can still use, is returned. Otherwise, also when it was found but its page cannot be opened again, the call fails with ambiguous_outcome. No other provider is tried.'
              : 'The call fails with ambiguous_outcome. No other provider is tried.',
      });
    } catch (error) {
      if (!(error instanceof PaymentError)) throw error;
      return this.redact({ ...base, accepted: false, route, problem: JSON.parse(JSON.stringify(error)) as Record<string, unknown> });
    }
  }

  /**
   * What capture, void or refund would act on: the same checks, without the change. This does ask the
   * provider about the payment.
   */
  async preview(operation: 'capture' | 'void' | 'refund', input: AmountRequest & { paymentId: string }, look?: Look): Promise<{ payment: Payment; amount: number; currency: string }> {
    const { payment, amount, currency, provider, book } = await this.#prepare(operation, input.paymentId, input, look);
    return { payment: this.#payment(provider, withRefunds(payment, book, true)), amount, currency };
  }

  /** A copy with every configured secret replaced, for anything about to be shown to an agent or logged. */
  redact<T>(value: T): T {
    const text = JSON.stringify(value);
    let clean = text;
    for (const secret of this.#secrets) clean = clean.replaceAll(JSON.stringify(secret).slice(1, -1), '[redacted]');
    return clean === text ? value : JSON.parse(clean) as T;
  }

  /** The provider's current answer about a payment. The only thing to trust when a customer returns. */
  async retrieve(id: string): Promise<Payment> {
    const { provider, nativeId } = this.#parseId(id);
    return this.#payment(provider, await this.#returned(provider, await this.#call(provider, 'retrieve', (connector, context) => connector.retrieve(nativeId, context))));
  }

  /** Looks for a payment by your reference, after an `ambiguous_outcome`. */
  async findByReference(input: { provider: string; reference: string }): Promise<Payment | undefined> {
    const found = await this.#call(input.provider, 'findByReference', (connector, context) => connector.findByReference!(input.reference, context), input.reference);
    return found && this.#payment(input.provider, await this.#returned(input.provider, found));
  }

  /** Takes money that was reserved with `create({ capture: false })`. */
  async capture(paymentId: string, input: AmountRequest = {}): Promise<Payment> {
    return this.#change('capture', paymentId, input, async (provider, request) =>
      this.#payment(provider, await this.#call(provider, 'capture', (connector, context) => connector.capture!(request, context))));
  }

  /** Releases reserved money, or cancels a payment the provider has not settled yet. */
  async void(paymentId: string, input: { idempotencyKey?: string | undefined } = {}): Promise<Payment> {
    return this.#change('void', paymentId, input, (provider, request) => this.#giveBack(provider, request, 'void', async () => {
      const payment = this.#payment(provider, await this.#call(provider, 'void', (connector, context) => connector.void!(request, context)));
      return { result: payment, status: payment.status === 'unknown' ? 'unknown' : payment.status === 'failed' ? 'failed' : 'succeeded' };
    }));
  }

  /**
   * Returns money. Pass an `idempotencyKey`: not every provider notices a repeated refund. All refunds of a payment that the
   * `store` knows of count together, under whichever id, and never come to more than was paid.
   */
  async refund(input: RefundRequest): Promise<Refund> {
    return this.#change('refund', input.paymentId, input, (provider, request) => this.#giveBack(provider, request, 'refund', async () => {
      const refund = await this.#call(provider, 'refund', (connector, context) => connector.refund!(request, context));
      return { result: this.#refund(provider, input.paymentId, refund), id: refund.id, status: refund.status };
    }));
  }

  /**
   * The provider's current answer about a refund. Its `paymentId` is the payment that the provider names, where it names one.
   * `sure` refuses a refund of any other payment than the one you pass, and one of which neither the provider nor the
   * `store` says which payment it belongs to.
   */
  async retrieveRefund(refund: { id: string; paymentId: string }, { sure = false }: { sure?: boolean } = {}): Promise<Refund> {
    const { provider, nativeId } = this.#parseId(refund.id);
    const parent = this.#parseId(refund.paymentId);
    const foreign = (code: PaymentErrorCode) => new PaymentError(code, 'This refund does not belong to that payment', { provider, operation: 'retrieveRefund' });
    if (parent.provider !== provider) throw foreign(sure ? 'permission_denied' : 'invalid_request');
    const found = await this.#call(provider, 'retrieveRefund', (connector, context) => connector.retrieveRefund!(nativeId, context));
    if (sure && found.paymentId !== parent.nativeId) {
      const payment = await this.#call(provider, 'retrieve', (connector, context) => connector.retrieve(parent.nativeId, context));
      const known = found.paymentId === undefined ? Object.values(await this.#refunds.read(nameOf(provider, payment))).some(({ id }) => id === found.id)
        : [payment.id, payment.transactionId].includes(found.paymentId);
      if (!known) throw foreign('permission_denied');
    }
    // It may have failed after it was accepted, and then there is room for another. Or nobody here had heard of it.
    if (found.paymentId !== undefined || found.status === 'failed') await this.#refunds.heard(`${provider}:${found.paymentId ?? parent.nativeId}`, found);
    return this.#refund(provider, sure || found.paymentId === undefined ? refund.paymentId : `${provider}:${found.paymentId}`, found);
  }

  /**
   * After `ambiguous_outcome` on a refund or a void: write down what a person found out from the provider. Until then the
   * money counts as returned, so no other refund can take its place. `happened: false` makes room for a new one, with a new
   * `idempotencyKey`. `idempotencyKey` here picks one refund of several.
   */
  async resolveRefund(input: { paymentId: string; happened: boolean; idempotencyKey?: string }): Promise<Payment> {
    if (typeof input.happened !== 'boolean') throw new PaymentError('invalid_request', 'happened must be true or false: look in the provider\'s dashboard first');
    const { provider, nativeId } = this.#parseId(input.paymentId);
    const payment = await this.#call(provider, 'retrieve', (connector, context) => connector.retrieve(nativeId, context));
    await this.#refunds.resolve(nameOf(provider, payment), input.happened, input.idempotencyKey);
    return this.#payment(provider, await this.#returned(provider, payment));
  }

  /**
   * For whatever keeps a durable state around this client, as `Engine` does: refunds are written there from now on, unless the
   * client was given a `store` of its own. What was refunded before still counts.
   */
  adoptState(state: IdempotencyStore): void {
    if (this.#options.store !== undefined || state instanceof MemoryIdempotencyStore) return;
    this.#refunds.moveTo(state);
    this.#forgetful = false;
  }

  /** Charges a saved card without the customer present. The token picks the provider; it is never moved. */
  async chargeSavedCard(input: ChargeSavedCardRequest): Promise<Payment> {
    this.#validate(input);
    const { provider, nativeId } = this.#parseId(input.token);
    const { idempotencyKey, ...fingerprinted } = input;
    return this.#once('charge', idempotencyKey, fingerprinted, async () => {
      const request = { ...input, token: nativeId, idempotencyKey: idempotencyKey ?? randomUUID() };
      const payment = await this.#call(provider, 'chargeSavedCard', (connector, context) => connector.chargeSavedCard!(request, context), input.reference);
      return this.#payment(provider, { ...payment, reference: payment.reference ?? input.reference });
    });
  }

  /** What a configured provider can do and what it needs, without calling it. */
  async describe(provider: string): Promise<Pick<Connector, 'id' | 'name' | 'capabilities' | 'credentials'> & { operations: Operation[]; requires: readonly string[]; health: ProviderHealth; cardFields?: CardFields; /** Credentials whose value stands for a key and is none, such as `sk_test_...`. */ placeholders?: string[] }> {
    const { connector, credentials } = await this.#configured(provider);
    const cardFields = connector.cardFields?.(credentials, this.environment);
    const placeholders = connector.credentials.map(({ name }) => name).filter((name) => isPlaceholder(credentials[name] ?? ''));
    return {
      id: connector.id, name: connector.name, capabilities: connector.capabilities, credentials: connector.credentials,
      operations: operationsOf(connector), requires: connector.requires ?? [], health: this.#health.snapshot(provider), ...(cardFields ? { cardFields } : {}), ...(placeholders.length > 0 ? { placeholders } : {}),
    };
  }

  /** Connectors passed in `options.connectors`. */
  get customConnectors(): readonly Connector[] {
    return this.#options.connectors ?? [];
  }

  get providers(): string[] {
    return Object.keys(this.#settings);
  }

  toJSON(): Record<string, unknown> {
    return { environment: this.environment, providers: this.providers };
  }

  [inspect.custom](): string {
    return `Payments ${inspect(this.toJSON())}`;
  }

  // --- internals ---------------------------------------------------------------------------------

  #validate<T extends CreatePaymentRequest | ChargeSavedCardRequest>(input: T): T {
    const bad = (message: string) => new PaymentError('invalid_request', message);
    if (!Number.isSafeInteger(input.amount) || input.amount <= 0) {
      throw bad(`amount must be a positive whole number of minor units (15000 for SAR 150.00), got ${input.amount}`);
    }
    if (typeof input.currency !== 'string' || !/^[A-Z]{3}$/.test(input.currency)) throw bad('currency must be a three-letter ISO 4217 code in capitals, such as "SAR"');
    currencyDigits(input.currency);
    if (typeof input.reference !== 'string' || input.reference.trim() === '' || input.reference.length > 100) {
      throw bad('reference must be 1 to 100 characters: your own order or invoice number');
    }
    rejectCardData(input);
    const request = { ...this.#defaults, ...defined(input) } as T;
    for (const field of ['returnUrl', 'cancelUrl', 'webhookUrl'] as const) {
      const url = (request as CreatePaymentRequest)[field];
      if (url !== undefined && !/^https?:\/\/[^\s]+$/i.test(url)) throw bad(`${field} must be an absolute http(s) URL`);
    }
    const { cardToken, provider } = request as CreatePaymentRequest;
    if (cardToken !== undefined) {
      if (typeof cardToken !== 'string' || !/^[A-Za-z][\w-]{7,199}$/.test(cardToken)) throw bad('cardToken must be the token that the provider\'s card fields returned');
      if (!provider) throw bad('cardToken belongs to one provider: name it in provider');
    }
    return request;
  }

  /** Loads the connector on first use and checks its credentials. */
  #configured(id: string): Promise<Configured> {
    if (!Object.hasOwn(this.#settings, id)) {
      const variables = requiredVariables[id];
      return Promise.reject(new PaymentError('configuration_error', `Provider "${id}" is not configured${variables ? `: it needs ${variables.join(', ') || `PAYMENT_PROVIDER=${id}`}` : ''}. Configured: ${this.providers.join(', ')}`));
    }
    let loading = this.#loading.get(id);
    if (!loading) {
      loading = (async () => {
        const custom = this.#options.connectors?.find((connector) => connector.id === id);
        const connector = custom ?? (await connectorLoaders[id]!()).default;
        const credentials = resolveCredentials(connector, this.#settings[id]?.credentials ?? {}, this.environment, this.#genericKeyOwner === id);
        for (const { name, secret } of connector.credentials) if (secret !== false && (credentials[name]?.length ?? 0) >= 6) this.#secrets.add(credentials[name]!);
        return { connector, credentials };
      })();
      this.#loading.set(id, loading);
      loading.catch(() => this.#loading.delete(id));
    }
    return loading;
  }

  #parseId(id: string): { provider: string; nativeId: string } {
    const separator = typeof id === 'string' ? id.indexOf(':') : -1;
    if (separator < 1 || separator === id.length - 1) {
      throw new PaymentError('invalid_request', 'Pass an id exactly as this library returned it, such as "tap:chg_…"');
    }
    return { provider: id.slice(0, separator), nativeId: id.slice(separator + 1) };
  }

  #payment(provider: string, { raw, ...payment }: ProviderPayment): Payment {
    const prefix = (id: string | undefined) => (id === undefined ? undefined : `${provider}:${id}`);
    const { failure } = payment;
    const result = {
      ...payment, id: prefix(payment.id), provider,
      ...(failure?.code === 'declined' && !failure.reason ? { failure: { ...failure, reason: declineReason(failure.providerCode, failure.message) } } : {}),
      ...(payment.transactionId === undefined ? {} : { transactionId: prefix(payment.transactionId) }),
      ...(payment.savedCard === undefined ? {} : { savedCard: { ...payment.savedCard, token: prefix(payment.savedCard.token) } }),
    };
    return withRaw(result, raw) as unknown as Payment;
  }

  #refund(provider: string, paymentId: string, { raw, ...refund }: ProviderRefund): Refund {
    return withRaw({ ...refund, id: `${provider}:${refund.id}`, provider, paymentId }, raw) as Refund;
  }

  #once<T>(operation: string, key: string | undefined, request: unknown, work: () => Promise<T>): Promise<T> {
    if (this.#forgetful) {
      this.#forgetful = false;
      console.warn('bridrail: this client moves real money, and keeps idempotency keys and refunds only in this process\'s memory. After a restart, or on another server, the same key could pay or refund again. Pass `store`, such as new FileStore(\'.bridrail\') from bridrail-fintech/store, or `store: new MemoryIdempotencyStore()` if this is what you want. See docs/stores.md');
    }
    if (key === undefined) return work();
    return runOnce(this.#store, `${operation}:${key}`, sha256Hex(canonicalJson(request)), this.#ttlMs, work, this.#now).then(({ result }) => result);
  }

  #change<T>(operation: 'capture' | 'void' | 'refund', paymentId: string, input: AmountRequest & { reason?: string | undefined }, work: (provider: string, request: ResolvedAmountRequest) => Promise<T>): Promise<T> {
    const { idempotencyKey, ...fingerprinted } = input;
    return this.#once(operation, idempotencyKey, { ...fingerprinted, paymentId }, async () => {
      rejectCardData(input);
      const { provider, payment, amount, currency } = await this.#prepare(operation, paymentId, input);
      return work(provider, { id: payment.transactionId ?? payment.id, amount, currency, payment, reason: input.reason, idempotencyKey: idempotencyKey ?? randomUUID() });
    });
  }

  /** What the provider says about a payment, together with the refunds that are known here. */
  async #returned(provider: string, payment: ProviderPayment): Promise<ProviderPayment> {
    if (!canBeReturned(payment)) return payment;
    const reports = (await this.#configured(provider)).connector.capabilities.reportsRefunds !== false;
    try {
      return withRefunds(payment, await this.#refunds.read(nameOf(provider, payment)), reports);
    } catch (error) {
      // Most providers say themselves what went back. Where they do not, "paid" would be a guess.
      if (reports) return payment;
      if (error instanceof PaymentError) throw error;
      throw new PaymentError('configuration_error', `The store could not be read, and ${provider} does not say whether a payment was refunded`, { provider, cause: error });
    }
  }

  /**
   * Sends a refund, or a void of a payment that was taken. It is written down before anything is sent, in one step with
   * the question whether there is room for it, so that no two can both take the last of a payment.
   */
  async #giveBack<T>(provider: string, request: ResolvedAmountRequest, operation: 'refund' | 'void', send: () => Promise<{ result: T; status: ProviderRefund['status']; id?: string }>): Promise<T> {
    const { payment, amount, idempotencyKey } = request;
    // Releasing money that was only reserved returns nothing.
    if (!canBeReturned(payment)) return (await send()).result;
    const [name, of] = [randomUUID(), nameOf(provider, payment)];
    await this.#refunds.reserve(of, name, { amount, key: idempotencyKey, ...(operation === 'void' ? { void: true as const } : {}) }, (book) => room(provider, operation, payment, amount, book));
    try {
      const { result, ...came } = await send();
      // Should this fail, the refund stays written down as sent, which counts as well. The answer matters more.
      await this.#refunds.settle(of, name, came).catch(() => undefined);
      return result;
    } catch (error) {
      if (error instanceof PaymentError && error.outcome === 'not_processed') await this.#refunds.release(of, name).catch(() => undefined);
      throw error;
    }
  }

  /** The shared start of capture, void and refund: look first, so amounts are checked and filled in. */
  async #prepare(operation: 'capture' | 'void' | 'refund', paymentId: string, input: AmountRequest, look?: Look): Promise<{ provider: string; payment: ProviderPayment; amount: number; currency: string; book: RefundBook }> {
    const { provider, nativeId } = this.#parseId(paymentId);
    const refuse = (code: PaymentErrorCode, message: string) => new PaymentError(code, message, { provider, operation });
    if (input.amount !== undefined && (!Number.isSafeInteger(input.amount) || input.amount <= 0)) throw refuse('invalid_request', 'amount must be a positive whole number of minor units');
    const { connector } = await this.#configured(provider);
    this.#requireOperation(connector, operation);
    const payment = await this.#call(provider, 'retrieve', (c, context) => c.retrieve(nativeId, context));
    look?.(this.#payment(provider, payment));
    const { status } = payment;
    if (status === 'unknown') throw refuse('provider_error', `${provider} did not give a readable status for this payment, so it cannot be changed safely`);
    const currency = payment.currency ?? input.currency;
    if (input.currency && currency !== input.currency) throw refuse('invalid_request', `The payment is in ${currency}, not ${input.currency}`);
    if (operation === 'capture' && status !== 'authorized') throw refuse('invalid_request', `Only an authorized payment can be captured; this one is ${status}`);
    if (operation === 'refund' && status !== 'succeeded' && status !== 'partially_refunded') {
      throw refuse('invalid_request', `Only a paid payment can be refunded; this one is ${status}${status === 'authorized' ? '; void it instead' : ''}`);
    }
    const book = operation !== 'capture' && canBeReturned(payment) ? await this.#refunds.read(nameOf(provider, payment)) : {};
    const { gone, lost } = totals(book);
    const left = payment.amount === undefined ? undefined : payment.amount - (operation === 'void' ? 0 : Math.max(payment.amountRefunded ?? 0, gone + lost));
    const amount = input.amount ?? (left !== undefined && left <= 0 ? payment.amount : left);
    if (amount === undefined || currency === undefined) throw refuse('invalid_request', `${provider} does not report this payment's amount: pass amount and currency`);
    if (operation !== 'capture') room(provider, operation, { ...payment, currency }, amount, book);
    if (left !== undefined && operation !== 'void') {
      if (amount > left) throw refuse('invalid_request', `Cannot ${operation} ${amount}: only ${left} of the payment is left`);
      const partial = operation === 'refund' ? connector.capabilities.partialRefund : connector.capabilities.partialCapture;
      if (!partial && amount !== payment.amount) throw refuse('unsupported_operation', `${provider} can only ${operation} the full amount`);
    }
    return { provider, payment, amount, currency, book };
  }

  #requireOperation(connector: Connector, operation: Operation): void {
    if (typeof connector[operation] !== 'function') {
      throw new PaymentError('unsupported_operation', `${connector.id} does not support ${operation}`, { provider: connector.id, operation });
    }
  }

  /** One operation on one provider, with bounded retries that can never charge twice. */
  async #call<T>(provider: string, operation: Operation, run: (connector: Connector, context: ConnectorContext) => Promise<T>, reference?: string, testing = false): Promise<T> {
    const { connector, credentials } = await this.#configured(provider);
    this.#requireOperation(connector, operation);
    const context = this.#context(connector, credentials, operation);
    const maxRetries = this.#options.maxRetries ?? 2;
    const repeatable = connector.capabilities.idempotent?.includes(operation) ?? false;
    const timeoutMs = this.#options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const began = this.#now();
    let late = false;

    for (let attempt = 1; ; attempt++) {
      const startedAt = this.#now();
      try {
        const result = await run(connector, context);
        // An answer without an id is no answer: nobody could ever ask about that payment.
        if (isObject(result) && 'id' in result && operation !== 'verifyWebhook' && !result['id']) throw context.fail(undefined, 'answered without an id', { code: ASKS.includes(operation) ? 'provider_error' : 'ambiguous_outcome' });
        this.#health.success(provider, this.#now() - startedAt, operation);
        this.#trace({ provider, operation, durationMs: this.#now() - startedAt, ok: true, attempt, ...(reference ? { reference } : {}) });
        return result;
      } catch (error) {
        const known = error instanceof PaymentError ? error : undefined;
        const technical = !known || known.code === 'provider_unavailable' || known.code === 'ambiguous_outcome';
        if (technical) this.#health.failure(provider, operation);
        else this.#health.success(provider, this.#now() - startedAt, operation);
        this.#trace({ provider, operation, durationMs: this.#now() - startedAt, ok: false, attempt, ...(known ? { errorCode: known.code } : {}), ...(reference ? { reference } : {}) });
        // A provider that hangs has used up the time there is: a customer is waiting, and so is the platform that may stop us.
        const inTime = this.#now() - began < timeoutMs;
        // Except once, where it knows the key: then the same request again is the way to learn what became of the first.
        const settles = repeatable && known?.code === 'ambiguous_outcome' && (inTime || !late);
        late ||= !inTime;
        const retry = known !== undefined && attempt <= maxRetries && (settles || (known.retryable && inTime && !testing));
        if (!retry) throw error;
        const wait = Math.max(200 * 2 ** (attempt - 1), known.retryAfterMs ?? 0);
        if (wait > 5000) throw error;
        await (this.#options.sleep ?? defaultSleep)(wait);
      }
    }
  }

  #context(connector: Connector, credentials: Readonly<Record<string, string>>, operation: Operation): ConnectorContext {
    const secrets = connector.credentials.filter((field) => field.secret !== false).map((field) => credentials[field.name] ?? '');
    let changed = false;
    return {
      credentials,
      environment: this.environment,
      now: this.#now,
      http: (request) => {
        changed ||= request.mutation === true;
        return sendHttp(request, { fetch: this.#options.fetch ?? fetch, timeoutMs: this.#options.timeoutMs ?? DEFAULT_TIMEOUT_MS, provider: connector.id, operation });
      },
      fail: (response: HttpResponse | undefined, message, options = {}) => {
        const code = options.code ?? defaultCode(response);
        // It took the request and gave an answer nobody can read. That is not "nothing happened".
        const outcome = options.outcome ?? (code === 'provider_error' && changed ? 'unknown' : undefined);
        return new PaymentError(code, scrub(`${connector.id}: ${message}`, secrets), {
          provider: connector.id, operation,
          ...(response ? { httpStatus: response.status } : {}),
          ...(options.providerCode ? { providerCode: options.providerCode } : {}),
          ...(outcome ? { outcome } : {}),
        });
      },
    };
  }

  #trace(event: TraceEvent): void {
    try {
      this.#options.onTrace?.(event);
    } catch {
      // A broken logger must not change what happens to a payment.
    }
  }

  /** After no answer to `create`: ask the provider whether the payment exists. */
  async #settle(provider: string, request: CreatePaymentRequest): Promise<Payment | undefined> {
    try {
      const found = await this.findByReference({ provider, reference: request.reference });
      // The search may find an earlier try for the same order. One that failed or ended says nothing about this one, and a
      // page nobody can open is no answer either: some providers do not repeat its address.
      const usable = found && (['succeeded', 'authorized', 'processing'].includes(found.status) || (found.status === 'requires_action' && found.nextAction !== undefined));
      return usable && found.amount === request.amount && found.currency === request.currency ? found : undefined;
    } catch {
      return undefined;
    }
  }

  async #noRoute(request: CreatePaymentRequest, plan: RoutePlan): Promise<PaymentError> {
    const only = plan.excluded.length === 1 ? plan.excluded[0] : undefined;
    if (only && Object.hasOwn(this.#settings, only.provider)) {
      const { connector, credentials } = await this.#configured(only.provider);
      const missing = missingFields(connector, request);
      const reason = whyNot(connector, credentials, this.environment, request);
      const code: PaymentErrorCode = reason === undefined ? 'provider_unavailable' : missing.length > 0 ? 'invalid_request' : 'unsupported_operation';
      return new PaymentError(code, `${only.provider} ${only.reason}`, { provider: only.provider, operation: 'create', attempts: plan.excluded, ...(missing.length > 0 ? { missing } : {}) });
    }
    const reasons = plan.excluded.map(({ provider, reason }) => `${provider} ${reason}`).join('; ');
    return new PaymentError('no_route', `No configured provider can take this payment: ${reasons}`, { operation: 'create', attempts: plan.excluded });
  }

  async #verifyWebhook(input: WebhookInput): Promise<WebhookEvent> {
    const provider = input.provider ?? (this.providers.length === 1 ? this.providers[0]! : undefined);
    if (provider === undefined) throw new PaymentError('invalid_request', 'Pass "provider": more than one is configured. Give each provider its own webhook URL');
    const { connector, credentials } = await this.#configured(provider);
    this.#requireOperation(connector, 'verifyWebhook');
    const webhook = rawWebhook(input);
    const event = await connector.verifyWebhook!(webhook, this.#context(connector, credentials, 'verifyWebhook'));
    const payment = event.payment && this.#payment(provider, await this.#returned(provider, event.payment));
    // Money can also go back from the provider's dashboard, and this may be the only time that anybody here hears of it.
    if (event.refund?.paymentId !== undefined && event.refund.id) await this.#refunds.heard(`${provider}:${event.refund.paymentId}`, event.refund);
    const refund = event.refund && this.#refund(provider, event.refund.paymentId === undefined ? '' : `${provider}:${event.refund.paymentId}`, event.refund);
    const type: WebhookEventType = refund ? `refund.${refund.status}` : payment ? eventType(payment.status) : 'other';
    // Without an id, what it says is what it is: two different ones are two events, and the same one again is a repeat.
    return withRaw({ id: event.id || `body:${sha256Hex(webhook.body)}`, type, provider, ...(payment ? { payment } : {}), ...(refund ? { refund } : {}) }, event.raw) as WebhookEvent;
  }

  async #handleWebhook(input: WebhookInput, handler: (event: WebhookEvent) => unknown): Promise<{ event: WebhookEvent; duplicate: boolean }> {
    const event = await this.#verifyWebhook(input);
    const key = `webhook:${event.provider}:${event.id}`;
    // A short lease: if this process dies in the handler, a later delivery must still get through.
    const existing = await this.#store.claim(key, { state: 'in_progress', fingerprint: event.id }, WEBHOOK_LEASE_MS);
    if (existing?.state === 'completed') return { event, duplicate: true };
    if (existing) throw new PaymentError('idempotency_in_progress', 'This webhook is already being handled');
    try {
      await handler(event);
    } catch (error) {
      await this.#store.delete(key);
      throw error;
    }
    await this.#store.put(key, { state: 'completed', fingerprint: event.id }, this.#ttlMs);
    return { event, duplicate: false };
  }
}

/** Without the fields that are there but undefined. */
function defined<T extends object>(value: T): T {
  const kept = { ...value };
  for (const key of Object.keys(kept) as (keyof T)[]) if (kept[key] === undefined) delete kept[key];
  return kept;
}

function providersFromEnvironment(named: string[]): Record<string, object> {
  const complete = Object.entries(requiredVariables).filter(([, variables]) => variables.length > 0 && variables.every((name) => process.env[name])).map(([id]) => id);
  return Object.fromEntries([...named, ...complete].map((id) => [id, {}]));
}

const ASKS: readonly Operation[] = ['retrieve', 'findByReference', 'retrieveRefund'];

/** One name for a payment with two ids: the money movement, once there is one. */
const nameOf = (provider: string, { id, transactionId }: ProviderPayment) => `${provider}:${transactionId ?? id}`;

/** Throws when this refund, on top of what is known, would return more than was paid. */
function room(provider: string, operation: 'refund' | 'void', { amount: paid, amountRefunded = 0, currency = '' }: ProviderPayment, amount: number, book: RefundBook): void {
  const { gone, lost } = totals(book);
  const returned = Math.max(amountRefunded, gone);
  const refuse = (message: string) => { throw new PaymentError('invalid_request', message, { provider, operation }); };
  if (operation === 'void' ? lost > 0 : paid !== undefined && lost > 0 && Math.max(returned, gone + lost) + amount > paid && returned + amount <= paid) {
    refuse(`${lost} ${currency} of this payment was sent back without a clear answer from ${provider}, so it counts as returned. Find out what became of it, then write it down with resolveRefund`);
  }
  if (operation === 'void' && returned > 0) refuse(`${returned} ${currency} of this payment was already returned, so it cannot be voided as a whole: refund the rest`);
  if (operation === 'refund' && paid !== undefined && returned > 0 && returned + amount > paid) refuse(`${returned} ${currency} of this payment was already returned, and ${amount} more would be over the ${paid} that was paid`);
}

export function operationsOf(connector: Connector): Operation[] {
  const all: Operation[] = ['create', 'retrieve', 'findByReference', 'capture', 'void', 'refund', 'retrieveRefund', 'chargeSavedCard', 'verifyWebhook'];
  return all.filter((operation) => typeof connector[operation] === 'function');
}

/**
 * Explicit credentials first, then `MOYASAR_SECRET_KEY`-style variables, then `PAYMENT_API_KEY`. That
 * last one only counts when a single provider is configured, so one provider's key is never sent to another.
 */
export function resolveCredentials(connector: Connector, given: Credentials, environment: Environment, onlyProvider = true): Readonly<Record<string, string>> {
  const known = new Set(connector.credentials.map((field) => field.name));
  const stray = Object.keys(given).filter((name) => name !== 'apiKey' && !known.has(name));
  if (stray.length > 0) {
    throw new PaymentError('configuration_error', `${connector.id} has no credential "${stray.join('", "')}". It takes: ${[...known].join(', ')}`, { provider: connector.id });
  }
  // iyzico has a credential that is really called apiKey: there the generic name would be a mix-up.
  const generic = known.has('apiKey') ? undefined : given['apiKey'];
  const resolved: Record<string, string> = {};
  const missing: string[] = [];
  for (const field of connector.credentials) {
    const variable = environmentVariable(connector.id, field.name);
    const value = (given[field.name] ?? (field.primary ? generic : undefined) ?? process.env[variable] ?? (field.primary && onlyProvider ? process.env['PAYMENT_API_KEY'] : undefined))?.trim();
    if (value) {
      if (field.values && !field.values.includes(value)) {
        throw new PaymentError('configuration_error', `${connector.id}: ${field.name} must be one of ${field.values.join(', ')}`, { provider: connector.id });
      }
      resolved[field.name] = value;
    } else if (field.required) missing.push(`${field.name}${field.primary && !known.has('apiKey') ? ' (or apiKey)' : ''}, or the ${variable} variable`);
  }
  if (missing.length > 0) {
    throw new PaymentError('configuration_error', `${connector.id} needs credentials: ${missing.join('; ')}`, { provider: connector.id, missing });
  }
  const refused = connector.checkCredentials?.(resolved, environment);
  if (refused) throw new PaymentError('configuration_error', `${connector.id}: ${refused}`, { provider: connector.id });
  return Object.freeze(resolved);
}

export function environmentVariable(provider: string, field: string): string {
  return `${provider}_${field.replace(/([a-z0-9])([A-Z])/g, '$1_$2')}`.replaceAll('-', '_').toUpperCase();
}

function eventType(status: PaymentStatus): WebhookEventType {
  if (status === 'requires_action' || status === 'processing') return 'payment.pending';
  if (status === 'partially_refunded') return 'payment.refunded';
  return `payment.${status}`;
}

/** `https://shop.example/webhooks/{provider}`: which provider it will be is only known once one is chosen. */
function addressed<T extends CreatePaymentRequest>(request: T, provider: string): T {
  return request.webhookUrl?.includes('{provider}') ? { ...request, webhookUrl: request.webhookUrl.replaceAll('{provider}', provider) } : request;
}

function defaultCode(response: HttpResponse | undefined): PaymentErrorCode {
  if (response?.status === 404) return 'not_found';
  return response && response.status >= 400 ? 'invalid_request' : 'provider_error';
}

function withRaw<T extends object>(value: T, raw: unknown): T & { raw: unknown } {
  for (const key of Object.keys(value) as (keyof T)[]) if (value[key] === undefined) delete value[key];
  return Object.defineProperty(value, 'raw', { value: raw, enumerable: false }) as T & { raw: unknown };
}

function rawWebhook(input: WebhookInput): RawWebhook {
  const { headers, url = '' } = input;
  const lookup = new Map<string, string>();
  for (const [name, value] of headers instanceof Headers ? headers.entries() : Object.entries(headers)) {
    const text = Array.isArray(value) ? value[0] : value;
    if (text !== undefined) lookup.set(name.toLowerCase(), text);
  }
  return {
    body: typeof input.body === 'string' ? input.body : Buffer.from(input.body).toString('utf8'),
    header: (name) => lookup.get(name.toLowerCase()),
    query: new URLSearchParams(url.includes('?') ? url.slice(url.indexOf('?') + 1) : /^https?:/i.test(url) ? '' : url),
  };
}

/** Raw card data must never pass through this library: it would pull your server into PCI DSS scope. */
function rejectCardData(value: unknown, depth = 0): void {
  if (typeof value !== 'object' || value === null || depth > 6) return;
  for (const [key, inner] of Object.entries(value)) {
    const cardNumber = /card|number|pan/i.test(key) && (typeof inner === 'string' || typeof inner === 'number') && isCardNumber(String(inner));
    if (RAW_CARD_FIELD.test(key) || cardNumber) {
      throw new PaymentError('invalid_request', `Do not send raw card data ("${key}"). Use the provider's hosted page or a saved-card token`);
    }
    // Free text too. A number of your own can look like a card by chance, so there only the whole value counts, and a
    // letter in front of it is enough. Addresses of pages carry ids and are not searched.
    if (typeof inner === 'string' && !/^phone$|url$/i.test(key) && holdsCardNumber(inner, /reference|key$|id$|token$/i.test(key))) {
      throw new PaymentError('invalid_request', `"${key}" holds what looks like a card number. Do not send raw card data. If it is a number of your own, put a letter in front of it, such as "order-"`);
    }
    rejectCardData(inner, depth + 1);
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
