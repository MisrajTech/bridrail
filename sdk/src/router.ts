import type { Connector, CreatePaymentRequest, Environment, PaymentMethod } from './types.ts';
import { sha256Hex } from './util.ts';

export type RoutingStrategy = 'priority' | 'weighted' | 'cost' | 'latency';

export interface RoutingCondition {
  currency?: string | string[];
  country?: string | string[];
  paymentMethod?: string | string[];
  /** Whole minor units, inclusive. */
  minAmount?: number;
  maxAmount?: number;
}

export interface RoutingRule {
  name?: string;
  when?: RoutingCondition;
  /** In order of preference. */
  providers: string[];
  strategy?: RoutingStrategy;
  /** For `weighted`. A provider without a weight counts as 1. */
  weights?: Record<string, number>;
}

export interface RoutingConfig {
  /** The first rule whose conditions hold decides. With none, every configured provider is a candidate. */
  rules?: RoutingRule[];
  /** Candidates, in order, when no rule applies. All configured providers when left out. */
  providers?: string[];
  strategy?: RoutingStrategy;
  weights?: Record<string, number>;
  /** For `cost`: what each provider charges you. `percent: 1.75` is 1.75%; `fixed` is in minor units. */
  fees?: Record<string, { percent?: number; fixed?: number }>;
  /** Try the next candidate when a provider certainly did not process the request. Defaults to true. */
  failover?: boolean;
}

export interface RoutePlan {
  /** Provider ids in the order they will be tried. */
  candidates: string[];
  excluded: { provider: string; reason: string }[];
  rule: string | undefined;
  strategy: RoutingStrategy;
}

export interface RouteInput {
  connectors: ReadonlyMap<string, { connector: Connector; credentials: Readonly<Record<string, string>> }>;
  environment: Environment;
  config: RoutingConfig;
  isAvailable(provider: string): boolean;
  latencyMs(provider: string): number | undefined;
}

function matches(value: string | undefined, wanted: string | string[] | undefined): boolean {
  if (wanted === undefined) return true;
  return value !== undefined && (Array.isArray(wanted) ? wanted : [wanted]).includes(value);
}

function ruleApplies(rule: RoutingRule, request: CreatePaymentRequest): boolean {
  const when = rule.when ?? {};
  return (
    matches(request.currency, when.currency) &&
    matches(request.country, when.country) &&
    matches(request.paymentMethod, when.paymentMethod) &&
    request.amount >= (when.minAmount ?? 0) &&
    request.amount <= (when.maxAmount ?? Infinity)
  );
}

/** The value at a dotted path, for checking `requires`. */
function at(value: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((v, key) => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[key] : undefined), value);
}

export function missingFields(connector: Connector, request: CreatePaymentRequest): string[] {
  return (connector.requires ?? []).filter((field) => !field.split('|').some((path) => {
    const value = at(request, path);
    return value !== undefined && value !== '' && !(Array.isArray(value) && value.length === 0);
  }));
}

/** National networks settle in their own currency only, whatever else the provider takes. */
const HOME_CURRENCY: Partial<Record<PaymentMethod, string>> = { mada: 'SAR', stc_pay: 'SAR', urpay: 'SAR', knet: 'KWD', benefit: 'BHD', naps: 'QAR', omannet: 'OMR', meeza: 'EGP', troy: 'TRY' };
/** False for a method that cannot be paid in this currency anywhere. */
export const canPayIn = (method: PaymentMethod, currency: string): boolean => (HOME_CURRENCY[method] ?? currency) === currency;

/** Why this provider cannot take this request, or undefined when it can. */
export function whyNot(connector: Connector, credentials: Readonly<Record<string, string>>, environment: Environment, request: CreatePaymentRequest): string | undefined {
  const { capabilities } = connector;
  if (!capabilities.currencies.includes(request.currency)) return `does not take ${request.currency}`;
  if (request.country && !capabilities.countries.includes(request.country)) return `does not serve ${request.country}`;
  if (request.paymentMethod && !capabilities.paymentMethods.includes(request.paymentMethod)) return `does not take ${request.paymentMethod}`;
  if (request.paymentMethod && !canPayIn(request.paymentMethod, request.currency)) return `${request.paymentMethod} takes only ${HOME_CURRENCY[request.paymentMethod]}`;
  if (request.capture === false && !capabilities.authorize) return 'cannot authorize without capturing';
  if (request.cardToken && connector.cardFields?.(credentials, environment)?.how !== 'token') return 'has no card fields set up here that make a token';
  if (request.saveCard && !capabilities.saveCard) return 'cannot save a card from its payment page';
  const missing = missingFields(connector, request);
  if (missing.length > 0) return `needs ${missing.map((field) => field.replaceAll('|', ' or ')).join(', ')}`;
  return connector.checkRequest?.(request, credentials, environment);
}

/**
 * Orders the providers that can take a request. The same request, configuration and health give the
 * same answer: weighted routing hashes the reference instead of drawing a random number, so a retried
 * order goes back to the provider it started with.
 */
export function planRoute(request: CreatePaymentRequest, input: RouteInput): RoutePlan {
  const { config, connectors } = input;
  const index = (config.rules ?? []).findIndex((rule) => ruleApplies(rule, request));
  const rule = index === -1 ? undefined : config.rules?.[index];
  const strategy = rule?.strategy ?? config.strategy ?? 'priority';
  const excluded: RoutePlan['excluded'] = [];

  const eligible = (rule?.providers ?? config.providers ?? [...connectors.keys()]).filter((provider) => {
    const entry = connectors.get(provider);
    const reason = !entry
      ? 'is not configured'
      : whyNot(entry.connector, entry.credentials, input.environment, request) ??
        (input.isAvailable(provider) ? undefined : 'is failing and has been paused by its circuit breaker');
    if (reason) excluded.push({ provider, reason });
    return reason === undefined;
  });

  return {
    candidates: order(eligible, strategy, request, input, rule?.weights ?? config.weights ?? {}),
    excluded,
    rule: rule ? rule.name ?? `rules[${index}]` : undefined,
    strategy,
  };
}

function order(providers: string[], strategy: RoutingStrategy, request: CreatePaymentRequest, input: RouteInput, weights: Record<string, number>): string[] {
  // `toSorted` is stable, so ties keep the configured order.
  if (strategy === 'cost') {
    const fee = (provider: string) => estimateFee(request.amount, input.config.fees?.[provider]) ?? Infinity;
    return providers.toSorted((a, b) => compare(fee(a), fee(b)));
  }
  if (strategy === 'latency') {
    // A provider with no measurements yet goes first, so that it gets one.
    return providers.toSorted((a, b) => compare(input.latencyMs(a) ?? 0, input.latencyMs(b) ?? 0));
  }
  if (strategy === 'weighted') {
    const weight = (provider: string) => Math.max(0, weights[provider] ?? 1);
    const total = providers.reduce((sum, provider) => sum + weight(provider), 0);
    let point = (Number.parseInt(sha256Hex(request.reference).slice(0, 12), 16) / 2 ** 48) * total;
    const chosen = providers.find((provider) => (point -= weight(provider)) < 0);
    if (chosen === undefined) return providers;
    return [chosen, ...providers.filter((p) => p !== chosen).toSorted((a, b) => weight(b) - weight(a))];
  }
  return providers;
}

/** Whole minor units, rounded half up. Undefined without a fee: a made-up one would be worse than none. */
export function estimateFee(amount: number, fee: { percent?: number; fixed?: number } | undefined): number | undefined {
  // Thousandths of a percent keep the sum in whole numbers: 1.75 * 100 is not exact in floating point.
  return fee && Math.floor((amount * Math.round((fee.percent ?? 0) * 1000) + 50_000) / 100_000) + (fee.fixed ?? 0);
}

function compare(a: number, b: number): number {
  return a === b ? 0 : a < b ? -1 : 1;
}
