// What may be in bridrail.config.json, and what the SDK makes of it.
import { isPaymentError, type CreatePaymentRequest, type PaymentsOptions } from 'bridrail-fintech';
import { parsePolicy, policySchema, validate, type Schema } from 'bridrail-fintech/agent';
import type { Data, Provider } from './data.ts';
import { AGENT_REPEATS } from './known-issues.ts';
import { client, findProvider, sampleRequest } from './sdk.ts';

const id: Schema = { type: 'string', pattern: '^[a-z0-9-]{1,40}$' };
const ids: Schema = { type: 'array', items: id, maxItems: 40 };
const strategy: Schema = { type: 'string', enum: ['priority', 'weighted', 'cost', 'latency'] };
const numbers: Schema = { type: 'object', additionalProperties: { type: 'number', minimum: 0 } };
const wholeNumber: Schema = { type: 'integer', minimum: 0 };

export const routingSchema: Schema = {
  type: 'object', additionalProperties: false, description: 'Same shape as `routing` in the SDK.',
  properties: {
    rules: {
      type: 'array', maxItems: 50, description: 'The first rule whose conditions hold decides.',
      items: {
        type: 'object', additionalProperties: false, required: ['providers'],
        properties: {
          name: { type: 'string', maxLength: 80 },
          when: { type: 'object', additionalProperties: false, properties: { currency: {}, country: {}, paymentMethod: {}, minAmount: wholeNumber, maxAmount: wholeNumber }, description: 'currency, country and paymentMethod take one text or a list. Amounts are whole minor units, inclusive.' },
          providers: { ...ids, description: 'In order of preference.' }, strategy, weights: numbers,
        },
      },
    },
    providers: { ...ids, description: 'Candidates, in order, when no rule applies.' }, strategy, weights: { ...numbers, description: 'For the strategy "weighted".' },
    fees: { type: 'object', additionalProperties: { type: 'object', additionalProperties: false, properties: { percent: { type: 'number', minimum: 0, maximum: 100 }, fixed: wholeNumber } }, description: 'By provider id, for the strategy "cost". percent 1.75 is 1.75%; fixed is in minor units.' },
    failover: { type: 'boolean', description: 'Try the next provider when one certainly did nothing. Default true.' },
  },
};

/** The part of PaymentsOptions that a file can hold. */
export const configSchema: Schema = {
  type: 'object', additionalProperties: false, description: 'bridrail.config.json. Credentials do not belong in it: they come from the environment.',
  properties: {
    environment: { type: 'string', enum: ['sandbox', 'production'], description: 'Default sandbox.' },
    provider: { ...id, description: 'The one provider to use. For several, use `providers`.' },
    providers: { type: 'object', additionalProperties: { type: 'object', additionalProperties: false, properties: {} }, description: 'Several providers by id, each with an empty object. The order is the default priority.' },
    routing: routingSchema,
    defaults: {
      type: 'object', additionalProperties: false,
      properties: { returnUrl: { type: 'string', pattern: '^https?://', maxLength: 2000 }, cancelUrl: { type: 'string', pattern: '^https?://', maxLength: 2000 }, webhookUrl: { type: 'string', pattern: '^https?://', maxLength: 2000 }, locale: { type: 'string', enum: ['ar', 'en', 'tr'] }, country: { type: 'string', pattern: '^[A-Z]{2}$' } },
    },
    timeoutMs: { type: 'integer', minimum: 1 }, maxRetries: wholeNumber, idempotencyTtlMs: { type: 'integer', minimum: 1 },
    health: { type: 'object', additionalProperties: false, properties: { failureThreshold: { type: 'integer', minimum: 1 }, cooldownMs: wholeNumber } },
  },
};

export interface Finding { severity: 'error' | 'warning'; path: string; message: string; fix: string }
export interface Checked {
  valid: boolean;
  findings: Finding[];
  providers: { id: string; name: string; status: string; environmentVariables: { name: string; required: boolean; secret: boolean }[]; requires: string[] }[];
  routes: { rule: string; sample: { amount: number; currency: string; country?: string; paymentMethod?: string }; candidates: string[]; excluded: { provider: string; reason: string }[] }[];
}

const list = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : typeof value === 'string' ? [value] : []);

export async function checkConfig(data: Data, config: Record<string, unknown>): Promise<Checked> {
  const findings: Finding[] = [];
  const add = (severity: Finding['severity'], path: string, message: string, fix: string) => void findings.push({ severity, path, message, fix });
  for (const { path, message } of validate(configSchema, config)) {
    add('error', path, message, message.startsWith('is not known') ? 'Remove it or correct its name. The SDK ignores a setting that it does not know, so it would have no effect.' : 'Correct the value.');
  }
  const rules = Array.isArray((config['routing'] as { rules?: unknown } | undefined)?.rules) ? (config['routing'] as { rules: Record<string, unknown>[] }).rules : [];
  for (const [index, rule] of rules.entries()) {
    const when = (rule?.['when'] ?? {}) as Record<string, unknown>;
    for (const name of ['currency', 'country', 'paymentMethod']) {
      const value = when[name];
      if (value !== undefined && (list(value).length === 0 || (Array.isArray(value) && list(value).length !== value.length))) add('error', `routing.rules[${index}].when.${name}`, 'must be text or a list of texts', 'Write it like "SAR" or ["SAR", "AED"].');
    }
  }
  if (findings.length > 0) return { valid: false, findings, providers: [], routes: [] };

  const options = config as PaymentsOptions & { providers?: Record<string, object> };
  if (options.provider && options.providers) add('error', 'provider', 'is set together with `providers`', 'Keep one of the two.');
  const named = options.provider ? [options.provider] : Object.keys(options.providers ?? {});
  if (named.length === 0) add('warning', 'providers', 'is missing, so the environment decides: PAYMENT_PROVIDER, or every provider whose keys are set', 'Name the providers here if this file should decide.');
  const providers: Provider[] = [];
  for (const name of named) {
    const path = options.provider ? 'provider' : `providers.${name}`;
    try {
      const provider = findProvider(data, name);
      if (provider.status === 'Planned') add('error', path, 'is Planned: the SDK has no connector for it', 'Choose a provider with status Experimental, or pass a connector of your own in code.');
      else providers.push(provider);
    } catch {
      add('error', path, 'is not a provider of the SDK', 'Use an id from list_providers. A connector of your own goes in `connectors`, in code.');
    }
  }
  if (options.environment === 'production' && named.includes('mock')) add('error', 'providers.mock', 'does not run in production', 'Remove it.');
  if (!options.environment) add('warning', 'environment', 'is not set, so the SDK uses the sandbox unless PAYMENT_ENVIRONMENT says otherwise', 'Set PAYMENT_ENVIRONMENT=production on the live server, and nowhere else.');

  const { routing = {} } = options;
  for (const [index, { when }] of (routing.rules ?? []).entries()) {
    if ((when?.minAmount !== undefined || when?.maxAmount !== undefined) && !when.currency) add('warning', `routing.rules[${index}].when`, 'has an amount without a currency, so it means other money in each one: 50000 is SAR 500.00 and KWD 50.000', 'Add `currency` to the rule.');
  }
  const groups = [{ path: 'routing', ...routing, providers: routing.providers ?? named }, ...(routing.rules ?? []).map((rule, index) => ({ path: `routing.rules[${index}]`, ...rule, weights: rule.weights ?? routing.weights }))];
  for (const { path, providers: wanted, strategy: chosen, weights } of groups) {
    for (const name of wanted) if (named.length > 0 && !named.includes(name)) add('error', `${path}.providers`, `names "${name}", which is not configured`, 'Add it to `providers`, or take it out of the rule.');
    if (wanted.length === 0 && path !== 'routing') add('error', `${path}.providers`, 'is empty, so every payment that matches fails with no_route', 'Name at least one provider.');
    const unpriced = wanted.filter((name) => !routing.fees?.[name]);
    if (chosen === 'cost' && unpriced.length > 0) add('warning', 'routing.fees', `has no entry for ${unpriced.join(', ')}, which the strategy "cost" puts last`, 'Enter the rates from your contracts.');
    if (chosen === 'weighted' && !weights) add('warning', `${path}.weights`, 'is missing, so every provider counts the same', 'Give each provider a weight.');
  }
  if (findings.some(({ severity }) => severity === 'error')) return { valid: false, findings, providers: describe(providers), routes: [] };

  // Now the SDK itself: one made-up payment for each rule, and one for when no rule applies.
  const routes: Checked['routes'] = [];
  if (providers.length > 0) {
    const samples = [...(routing.rules ?? []).map((rule, index) => ({ rule: rule.name ?? `rules[${index}]`, when: rule.when ?? {}, wanted: rule.providers })), { rule: '(no rule)', when: {}, wanted: routing.providers ?? named }];
    for (const { rule, when, wanted } of samples) {
      const first = providers.find((provider) => provider.id === wanted[0]) ?? providers[0]!;
      const currency = list(when.currency)[0] ?? first.currencies[0]!;
      const country = list(when.country)[0];
      const paymentMethod = list(when.paymentMethod)[0];
      const amount = Math.max(15000, when.minAmount ?? 0) > (when.maxAmount ?? Infinity) ? when.maxAmount! : Math.max(15000, when.minAmount ?? 0);
      const sample = { amount, currency, ...(country ? { country } : {}), ...(paymentMethod ? { paymentMethod } : {}) };
      try {
        const payments = client(providers, { routing, environment: options.environment, defaults: options.defaults ?? {} }, { currency, country });
        const plan = await payments.route({ ...sampleRequest({ ...sample, reference: 'order_123' }), ...sample } as CreatePaymentRequest);
        if (rule !== '(no rule)' && plan.rule !== rule) {
          add('warning', `routing.rules (${rule})`, `is not reached by a payment that fits it: "${plan.rule ?? 'no rule'}" comes first`, 'Put the narrower rule before the wider one.');
          continue;
        }
        routes.push({ rule, sample, candidates: plan.candidates, excluded: plan.excluded });
        if (plan.candidates.length === 0) add(rule === '(no rule)' ? 'warning' : 'error', rule === '(no rule)' ? 'routing.providers' : `routing.rules (${rule})`, `leaves no provider for ${currency}${paymentMethod ? ` and ${paymentMethod}` : ''}: ${plan.excluded.map(({ provider, reason }) => `${provider} ${reason}`).join('; ')}`, 'Name a provider that takes this payment. A rule that matches does not fall through to the next one.');
      } catch (error) {
        if (!isPaymentError(error)) throw error;
        add('error', rule === '(no rule)' ? '(config)' : `routing.rules (${rule})`, error.message, error.nextStep);
      }
    }
  }
  return { valid: !findings.some(({ severity }) => severity === 'error'), findings, providers: describe(providers), routes };
}

const describe = (providers: Provider[]): Checked['providers'] => providers.map(({ id: name, name: title, status, credentials, requires }) => ({
  id: name, name: title, status, requires, environmentVariables: credentials.map(({ variable, required, secret }) => ({ name: variable, required, secret })),
}));

/** The public key of RFC 8032's first test vector. Nobody can sign with it here, and it only stands in for a missing one. */
const EXAMPLE_PUBLIC_KEY = 'MCowBQYDK2VwAyEA11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=';

/** An agent's policy, checked by the SDK. Keys and hashes are left out by whoever asks, and stand-ins take their place. */
export function checkPolicy(policy: Record<string, unknown>): Checked {
  const grants = Array.isArray(policy['grants']) ? policy['grants'] : policy['grants'];
  const approvers = Array.isArray(policy['approvers']) ? policy['approvers'].map((approver: unknown) => (typeof approver === 'object' && approver !== null ? { publicKey: EXAMPLE_PUBLIC_KEY, ...approver } : approver)) : policy['approvers'];
  const complete = { ...policy, ...(grants === undefined ? {} : { grants }), ...(approvers === undefined ? {} : { approvers }) };
  const findings: Finding[] = validate(policySchema, complete).map(({ path, message }) => ({ severity: 'error', path, message, fix: 'Correct it. The server does not start with a policy that it cannot read in full.' }));
  if (findings.length === 0) {
    try {
      const parsed = parsePolicy(complete);
      for (const [index, grant] of parsed.grants.entries()) {
        if (!grant.keyHash) findings.push({ severity: 'warning', path: `grants[${index}].keyHash`, message: 'is not here, so nobody can use this grant over HTTP', fix: 'Make a pair with `npx bridrail-fintech grant-key`, and put the hash in your own copy of the file. Do not send it here.' });
        if (grant.limits && !grant.approvalAbove) findings.push({ severity: 'warning', path: `grants[${index}].approvalAbove`, message: 'is missing, so no amount within the limits needs a person', fix: 'Set an amount in minor units for each currency, or 0 to ask every time.' });
        for (const operation of ['create_payment', 'charge_saved_card']) if (grant.allow.includes(operation)) findings.push({ severity: 'warning', path: `grants[${index}].allow`, message: `has ${operation}, and a repeat is only recognised for 24 hours`, fix: AGENT_REPEATS });
        if (grant.production) findings.push({ severity: 'warning', path: `grants[${index}].production`, message: 'allows real money', fix: 'Leave it out until the grant has been tried in the sandbox.' });
      }
    } catch (error) {
      if (!isPaymentError(error)) throw error;
      findings.push({ severity: 'error', path: '(policy)', message: error.message, fix: error.nextStep });
    }
  }
  return { valid: !findings.some(({ severity }) => severity === 'error'), findings, providers: [], routes: [] };
}
