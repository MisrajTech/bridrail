import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { environmentVariable, operationsOf, type Payments } from './client.ts';
import { isOperation, operationNames, operations, type OperationName } from './contract.ts';
import { PaymentError } from './errors.ts';
import { MemoryIdempotencyStore, runOnce, type StateStore } from './idempotency.ts';
import { checkApproval, encodeApprovalRequest, grantForKey, mayUse, needsLimit, OPERATOR, parsePolicy, type ApprovalSubject, type Grant, type Policy } from './policy.ts';
import { connectorLoaders, requiredVariables } from './registry.ts';
import { assertValid, type Schema } from './schema.ts';
import type { AuditEntry, AuditLog } from './audit.ts';
import type { Connector, CreatePaymentRequest, Payment } from './types.ts';
import { canonicalJson, isObject, obj, sha256Hex, type Json } from './util.ts';

export interface EngineOptions {
  payments: Payments;
  policy?: Policy | undefined;
  /** Idempotency records and spending counters. In memory unless you pass a durable one such as `FileState`. */
  state?: StateStore;
  /** Required with a policy. */
  audit?: AuditLog;
  now?: () => number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Set by the operator's configuration. A caller that could change them could redirect notifications. */
const OPERATOR_FIELDS = ['webhookUrl', 'providerOptions'];

/**
 * Runs every operation of the contract, for every surface: check the input, check the permission, apply
 * limits and approvals, remember the attempt, write the audit log, then call the same `Payments` client
 * that applications use. No surface has rules of its own.
 */
export class Engine {
  readonly payments: Payments;
  readonly #policy: Policy | undefined;
  readonly #state: StateStore;
  readonly #audit: AuditLog | undefined;
  readonly #now: () => number;
  #catalogue: Promise<Map<string, Json>> | undefined;

  constructor(options: EngineOptions) {
    this.payments = options.payments;
    this.#policy = options.policy && parsePolicy(options.policy);
    if (this.#policy && !options.audit) throw new PaymentError('configuration_error', 'A policy needs an audit log');
    this.#state = options.state ?? new MemoryIdempotencyStore();
    // What was refunded has to outlast this process wherever limits and attempts do.
    if (options.state) this.payments.adoptState(options.state);
    this.#audit = options.audit;
    this.#now = options.now ?? Date.now;
  }

  /** The grant that belongs to a key, or undefined. */
  authenticate(key: string): Grant | undefined {
    return grantForKey(this.#policy, key);
  }

  grant(id: string): Grant {
    const grant = this.#policy?.grants.find((candidate) => candidate.id === id);
    if (!grant) throw new PaymentError('configuration_error', `The policy has no grant "${id}"`);
    return grant;
  }

  operationsFor(grant: Grant): OperationName[] {
    return operationNames.filter((name) => mayUse(grant, name));
  }

  /** The input schema as this caller may use it. */
  inputSchema(name: OperationName, grant: Grant): Schema {
    const schema = operations[name].input;
    if (!limited(grant)) return schema;
    return { ...schema, properties: Object.fromEntries(Object.entries(schema.properties ?? {}).filter(([field]) => !OPERATOR_FIELDS.includes(field))) };
  }

  async call(name: string, input: unknown, grant: Grant): Promise<Json> {
    if (!isOperation(name)) throw new PaymentError('invalid_request', `There is no operation "${name}". Known: ${operationNames.join(', ')}`);
    const entry = { auditId: randomUUID(), caller: grant.id, operation: name, environment: this.payments.environment };
    let request: Json = {};
    try {
      this.#allow(name, grant);
      // Sets aside undefined values and anything that is not plain data.
      request = JSON.parse(JSON.stringify(input ?? {})) as Json;
      assertValid(this.inputSchema(name, grant), request);
      this.#inScope(name, request, grant);
      if (operations[name].stage === 'execute') return this.#clean(await this.#execute(name, request, grant, entry), grant);
      const result = await this.#look(name, request, grant);
      if (operations[name].stage === 'read') await this.#note({ ...entry, event: 'read', ...about(request) });
      return this.#clean(result, grant);
    } catch (error) {
      if (error instanceof PaymentError && ['permission_denied', 'limit_exceeded', 'approval_required'].includes(error.code)) {
        await this.#note({ ...entry, event: 'denied', ...about(request), code: error.code });
      }
      throw error;
    }
  }

  #allow(name: OperationName, grant: Grant): void {
    const refuse = (message: string) => new PaymentError('permission_denied', message, { operation: name });
    if (grant.expiresAt && Date.parse(grant.expiresAt) <= this.#now()) throw refuse(`The grant "${grant.id}" has expired`);
    if (!mayUse(grant, name)) throw refuse(`"${grant.id}" may not use ${name}`);
    if (operations[name].stage === 'execute' && this.payments.environment === 'production' && !grant.production) throw refuse(`"${grant.id}" may not execute in production`);
  }

  #inScope(name: OperationName, request: Json, grant: Grant): void {
    if (operations[name].stage === 'discover') return;
    const ids: string[] = [request['paymentId'], request['refundId'], request['token'], ...((request['payments'] as Json[] | undefined) ?? []).map((payment) => payment['paymentId'])];
    const used = [request['provider'] as string | undefined, ...ids.map((id) => id?.split(':')[0])];
    for (const provider of used) {
      if (provider && grant.providers && !grant.providers.includes(provider)) throw new PaymentError('permission_denied', `"${grant.id}" may not use ${provider}`, { operation: name });
    }
    if (request['reference'] !== undefined) this.#ownReference(request['reference'], grant);
  }

  #ownReference(reference: string | undefined, grant: Grant): void {
    if (!grant.referencePrefix || reference?.startsWith(grant.referencePrefix)) return;
    throw new PaymentError('permission_denied', `"${grant.id}" may only use payments whose reference starts with "${grant.referencePrefix}"`);
  }

  async #ownPayment(paymentId: string, grant: Grant): Promise<void> {
    if (grant.referencePrefix) this.#ownReference((await this.payments.retrieve(paymentId)).reference, grant);
  }

  // ── Moving money ─────────────────────────────────────────────────────────────────────────────────

  async #execute(name: OperationName, request: Json, grant: Grant, entry: Omit<AuditEntry, 'event'>): Promise<Json> {
    const { approval, ...details } = request;
    const { key, details: fingerprinted } = attempt(details);
    // A key that a caller made up is its own: another caller with the same one must neither get this result nor block
    // it. Without a key the payment itself is the key, for everybody, so that one invoice is paid once.
    const chosen = details['idempotencyKey'] as string | undefined;
    const owned = limited(grant) && chosen !== undefined ? `${grant.id}/${key}` : key;
    const { result, repeated } = await runOnce(this.#state, `engine:${name}:${owned}`, sha256Hex(canonicalJson(fingerprinted)), DAY_MS, async () => {
      const moved = await this.#target(name, fingerprinted, grant);
      const subject = this.#subject(name, fingerprinted, key, moved, grant);
      const approvedBy = this.#decide(subject, grant, approval as string | undefined);
      const release = await this.#reserve(subject, grant);
      const facts = { ...entry, ...about(fingerprinted), amount: moved.amount, currency: moved.currency, approvedBy };
      try {
        await this.#audit?.append({ ...facts, event: 'intent' });
      } catch (error) {
        await release();
        throw new PaymentError('configuration_error', 'The audit log could not be written, so nothing was sent', { cause: error });
      }
      const providerKey = chosen !== undefined && !limited(grant) ? chosen : `fr-${sha256Hex(`${name}:${owned}`).slice(0, 40)}`;
      try {
        const done = JSON.parse(JSON.stringify(await this.#run(name, { ...fingerprinted, ...moved }, providerKey, grant))) as Json;
        await this.#note({ ...facts, event: 'result', provider: done['provider'], paymentId: done['paymentId'] ?? done['id'], status: done['status'], outcome: 'answered' });
        return { ...done, auditId: entry.auditId };
      } catch (error) {
        const { code = 'unexpected_error', outcome = 'unknown' } = error instanceof PaymentError ? error : {};
        // Money that may have moved keeps counting against the limit.
        if (outcome === 'not_processed') await release();
        await this.#note({ ...facts, event: 'result', code, outcome });
        throw error;
      }
    }, this.#now);
    if (!repeated) return result;
    // Someone else's result, unless the payment is this caller's too.
    if (fingerprinted['paymentId'] !== undefined) await this.#ownPayment(fingerprinted['paymentId'], grant);
    await this.#note({ ...entry, event: 'replayed', ...about(fingerprinted) });
    return { ...result, replayed: true };
  }

  /** The amount that will move. For a change to a payment, the provider is asked first. */
  async #target(name: OperationName, details: Json, grant: Grant): Promise<{ amount?: number; currency?: string }> {
    if (details['paymentId'] === undefined) return { amount: details['amount'], currency: details['currency'] };
    // The operator has no limits to check, and the client looks at the payment itself. The client also counts what was
    // returned of each payment, for every caller, so that no two of them give the same money back.
    if (!limited(grant)) return {};
    const change = { capture_payment: 'capture', void_payment: 'void', refund_payment: 'refund' }[name as 'void_payment'] as 'void';
    const { amount, currency } = await this.payments.preview(change, details as { paymentId: string }, this.#owner(grant));
    return { amount, currency };
  }

  #subject(name: OperationName, details: Json, key: string, target: { amount?: number; currency?: string }, grant: Grant): ApprovalSubject {
    return { caller: grant.id, operation: name, environment: this.payments.environment, key, ...target, input: details };
  }

  /** Throws unless this may go ahead now. Returns who approved it, if someone had to. */
  #decide(subject: ApprovalSubject, grant: Grant, token: string | undefined): string | undefined {
    const { operation, amount = 0, currency = '' } = subject;
    if (!limited(grant) || !needsLimit(operation)) return undefined;
    const limit = grant.limits?.[currency];
    if (!limit) throw new PaymentError('limit_exceeded', `"${grant.id}" has no limit for ${currency}, so it cannot use it`, { operation });
    if (amount > limit.perTransaction) throw new PaymentError('limit_exceeded', `${amount} ${currency} is over the limit of ${limit.perTransaction} for one transaction`, { operation });
    // Once approvals are in use, a currency nobody thought of needs one as well.
    const above = grant.approvalAbove ? grant.approvalAbove[currency] ?? 0 : Infinity;
    if (amount <= above) return undefined;
    if (token) return checkApproval(token, subject, this.#policy?.approvers, this.#now());
    throw new PaymentError('approval_required', `${operation} of ${amount} ${currency} needs a person's approval`, { operation, approvalRequest: encodeApprovalRequest(subject) });
  }

  /** Counts this against the day's limit before anything is sent. Returns how to take that back. */
  async #reserve({ operation, amount = 0, currency = '' }: ApprovalSubject, grant: Grant, onlyCheck = false): Promise<() => Promise<void>> {
    const limit = limited(grant) && needsLimit(operation) ? grant.limits?.[currency] : undefined;
    if (!limit) return async () => {};
    const key = `limit:${grant.id}:${operation}:${currency}:${new Date(this.#now()).toISOString().slice(0, 10)}`;
    const stop = new Error('only checking');
    await this.#state.update(key, 2 * DAY_MS, (current) => {
      const used = { amount: 0, count: 0, ...obj(current) };
      if (used.amount + amount > limit.perDay) throw new PaymentError('limit_exceeded', `${amount} ${currency} is more than is left for today: ${used.amount} of ${limit.perDay} is used`, { operation });
      if (used.count + 1 > limit.countPerDay) throw new PaymentError('limit_exceeded', `All ${limit.countPerDay} for today are used`, { operation });
      if (onlyCheck) throw stop;
      return { amount: used.amount + amount, count: used.count + 1 };
    }).catch((error: unknown) => { if (error !== stop && (error as Error).cause !== stop) throw error; });
    return () => this.#state.update(key, 2 * DAY_MS, (current) => {
      const used = { amount, count: 1, ...obj(current) };
      return { amount: Math.max(0, used.amount - amount), count: Math.max(0, used.count - 1) };
    }).catch(() => undefined);
  }

  #run(name: OperationName, details: Json, idempotencyKey: string, grant: Grant): Promise<object> {
    const { paymentId, ...rest } = { ...details, idempotencyKey } as Json;
    switch (name) {
      case 'capture_payment': return this.payments.capture(paymentId, rest);
      case 'void_payment': return this.payments.void(paymentId, { idempotencyKey });
      case 'refund_payment': return this.payments.refund({ ...rest, paymentId });
      case 'charge_saved_card': return this.payments.chargeSavedCard(rest as Parameters<Payments['chargeSavedCard']>[0]);
      default: return this.payments.create(rest as CreatePaymentRequest, { providers: grant.providers });
    }
  }

  // ── Everything else ──────────────────────────────────────────────────────────────────────────────

  async #look(name: OperationName, request: Json, grant: Grant): Promise<Json> {
    const { payments } = this;
    switch (name) {
      case 'list_providers': {
        const wanted = (entry: Json) => (['country', 'currency', 'paymentMethod', 'operation'] as const).every((field) => {
          const list = { country: 'countries', currency: 'currencies', paymentMethod: 'paymentMethods', operation: 'operations' }[field];
          return request[field] === undefined || (entry[list] as string[]).includes(request[field]);
        }) && (request['configured'] === undefined || entry['configured'] === request['configured']);
        const summary = ({ id, name: title, configured, countries, currencies, paymentMethods, operations: can, requires, verification }: Json) => ({ id, name: title, configured, countries, currencies, paymentMethods, operations: can, requires, verification });
        return { providers: [...(await this.#providers()).values()].filter(wanted).map(summary) };
      }
      case 'describe_provider': {
        const entry = (await this.#providers()).get(request['provider']);
        if (!entry) throw new PaymentError('not_found', `There is no provider "${request['provider']}". Use list_providers`);
        return entry;
      }
      case 'check_configuration': return this.#configuration(request['provider'], grant);
      case 'simulate_payment': {
        const { idempotencyKey: _, ...payment } = request;
        const simulation = await payments.simulate(payment as CreatePaymentRequest, { providers: grant.providers });
        return { ...simulation, policy: await this.#verdict('create_payment', request, async () => ({ amount: request['amount'], currency: request['currency'] }), grant) };
      }
      case 'simulate_change': {
        const { change, ...rest } = request;
        let preview: Awaited<ReturnType<Payments['preview']>> | undefined;
        let problem: unknown;
        try {
          preview = await payments.preview(change, rest as { paymentId: string }, this.#owner(grant));
        } catch (error) {
          // Whose payment it is comes first: what is wrong with somebody else's is not for this caller.
          if (!(error instanceof PaymentError) || error.code === 'permission_denied') throw error;
          problem = error;
        }
        if (!preview) return { accepted: false, policy: { decision: 'denied', reason: 'The change itself would be refused' }, problem };
        const { amount, currency, payment } = preview;
        return { accepted: true, amount, currency, payment, policy: await this.#verdict(`${change}_payment` as OperationName, rest, async () => ({ amount, currency }), grant) };
      }
      case 'get_payment': return this.#owned(await payments.retrieve(request['paymentId']), grant);
      case 'find_payment': {
        const payment = await payments.findByReference(request as { provider: string; reference: string });
        return payment ? { found: true, payment } : { found: false };
      }
      case 'get_refund':
        await this.#ownPayment(request['paymentId'], grant);
        // The payment is this caller's. That says nothing about the refund, until it is shown to belong to that payment.
        return payments.retrieveRefund({ id: request['refundId'], paymentId: request['paymentId'] }, { sure: Boolean(limited(grant) && (grant.referencePrefix || grant.providers)) });
      default: return this.#reconcile(request['payments'] as Json[], grant);
    }
  }

  /** Refuses a payment that is not this caller's as soon as it is read. */
  #owner(grant: Grant): (payment: Payment) => void {
    return ({ reference }) => this.#ownReference(reference, grant);
  }

  #owned(payment: Payment, grant: Grant): Payment {
    this.#ownReference(payment.reference, grant);
    return payment;
  }

  /** The same checks as `#execute`, reported instead of acted on. */
  async #verdict(name: OperationName, request: Json, target: () => Promise<{ amount?: number; currency?: string }>, grant: Grant): Promise<Json> {
    try {
      this.#allow(name, grant);
      const { key, details } = attempt(request);
      const subject = this.#subject(name, details, key, await target(), grant);
      await this.#reserve(subject, grant, true);
      this.#decide(subject, grant, undefined);
      return { decision: 'allowed' };
    } catch (error) {
      if (!(error instanceof PaymentError)) throw error;
      return { decision: error.code === 'approval_required' ? 'approval_required' : 'denied', reason: error.message, approvalRequest: error.approvalRequest };
    }
  }

  async #reconcile(recorded: Json[], grant: Grant): Promise<Json> {
    const check = async ({ paymentId, ...ours }: Json): Promise<Json> => {
      try {
        const theirs = this.#owned(await this.payments.retrieve(paymentId), grant) as unknown as Json;
        const fields = Object.keys(ours);
        const differences = fields.filter((field) => theirs[field] !== undefined && theirs[field] !== ours[field]).map((field) => ({ field, recorded: ours[field], provider: theirs[field] }));
        const unsure = theirs['status'] === 'unknown' || fields.some((field) => theirs[field] === undefined);
        return { paymentId, result: unsure ? 'unresolved' : differences.length > 0 ? 'mismatched' : 'matched', differences };
      } catch (error) {
        if (!(error instanceof PaymentError)) throw error;
        return { paymentId, result: 'unresolved', differences: [], problem: error };
      }
    };
    const results: Json[] = [];
    for (let start = 0; start < recorded.length; start += 10) results.push(...await Promise.all(recorded.slice(start, start + 10).map(check)));
    const count = (result: string) => results.filter((entry) => entry['result'] === result).length;
    return { matched: count('matched'), mismatched: count('mismatched'), unresolved: count('unresolved'), results };
  }

  async #configuration(only: string | undefined, grant: Grant): Promise<Json> {
    const known = await this.#providers();
    if (only && !known.has(only)) throw new PaymentError('not_found', `There is no provider "${only}". Use list_providers`);
    const providers = await Promise.all((only ? [only] : this.payments.providers).map(async (provider) => {
      try {
        const { placeholders } = await this.payments.describe(provider);
        if (placeholders) return { provider, ready: false, missing: placeholders.map((name) => environmentVariable(provider, name)), problem: `${provider}: ${placeholders.join(' and ')} still ${placeholders.length > 1 ? 'hold placeholders' : 'holds a placeholder'}, not a real key` };
        return { provider, ready: true };
      } catch (error) {
        const missing = (requiredVariables[provider] ?? []).filter((name) => !process.env[name]);
        return { provider, ready: false, missing, problem: (error as Error).message };
      }
    }));
    const { id: caller, providers: scope, referencePrefix, limits, approvalAbove, production = false, expiresAt } = grant;
    const permissions = { caller, operations: this.operationsFor(grant), providers: scope, referencePrefix, limits, approvalAbove, production, expiresAt };
    return { environment: this.payments.environment, ready: providers.some(({ ready }) => ready), providers, permissions };
  }

  /** What the connectors say about themselves, joined with the researched facts in the registry. */
  #providers(): Promise<Map<string, Json>> {
    this.#catalogue ??= (async () => {
      const { providers: researched } = JSON.parse(readFileSync(new URL('../registry/providers.json', import.meta.url), 'utf8')) as { providers: Json[] };
      const custom = this.payments.customConnectors;
      const builtIn = await Promise.all(Object.values(connectorLoaders).map(async (load) => (await load()).default));
      const describe = (connector: Connector): Json => {
        const facts = custom.includes(connector) ? undefined : researched.find(({ id }) => id === connector.id);
        const { capabilities: c } = connector;
        const evidence = obj(facts?.['verification']);
        return {
          id: connector.id, name: connector.name, configured: this.payments.providers.includes(connector.id), countries: c.countries, currencies: c.currencies, paymentMethods: c.paymentMethods,
          operations: operationsOf(connector), requires: connector.requires ?? [], verification: !facts ? 'custom' : evidence['production'] ? 'production' : evidence['sandbox'] ? 'sandbox' : 'fixtures',
          checkout: c.checkout, authorize: c.authorize === true, needsCapture: c.needsCapture === true, partialCapture: c.partialCapture === true, partialRefund: c.partialRefund === true, saveCard: c.saveCard === true, webhook: c.webhook,
          credentials: connector.credentials.map(({ name, required = false, description, values }) => ({ name, variable: environmentVariable(connector.id, name), required, description, values })),
          limitations: facts?.['limitations'] ?? [], documentation: facts?.['documentation'] ?? undefined,
        };
      };
      return new Map([...builtIn.filter(({ id }) => !custom.some((connector) => connector.id === id)), ...custom].map((connector) => [connector.id, describe(connector)]));
    })();
    return this.#catalogue;
  }

  /** Plain data, without anything this caller must not see. */
  #clean(result: Json, grant: Grant): Json {
    const plain = this.payments.redact(JSON.parse(JSON.stringify(result)) as Json);
    if (!mayUse(grant, 'charge_saved_card')) for (const payment of [plain, plain['payment']]) if (isObject(payment)) delete payment['savedCard'];
    return plain;
  }

  /** For entries that must not hold up an answer that is already here. */
  async #note(entry: AuditEntry): Promise<void> {
    await this.#audit?.append(entry).catch(() => console.error(`bridrail: the audit log could not be written (${entry.event} ${entry.auditId})`));
  }
}

/** Only the constant itself is unlimited: a grant that merely calls itself "operator" is not. */
const limited = (grant: Grant) => grant !== OPERATOR;

/** Which attempt a request belongs to. The same details are the same attempt unless a key says otherwise. */
function attempt(request: Json): { key: string; details: Json } {
  const { idempotencyKey, ...details } = request;
  return { key: idempotencyKey ?? details['reference'] ?? sha256Hex(canonicalJson(details)), details };
}

function about(request: Json): Partial<AuditEntry> {
  const { provider, reference, paymentId, amount, currency } = request;
  return { provider: provider ?? paymentId?.split(':')[0], reference, paymentId, amount, currency };
}
