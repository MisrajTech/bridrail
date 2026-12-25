import type { PaymentErrorCode } from './errors.ts';
import type { Schema } from './schema.ts';
import type { PaymentMethod, PaymentStatus, RefundStatus } from './types.ts';

/**
 * Every operation, once. The MCP tools, REST routes, OpenAPI document, commands, JSON schemas and agent
 * guides are all made from this table; `engine.ts` runs it.
 *
 * `discover` and `simulate` contact nobody. `read` asks a provider and changes nothing. `execute` can
 * move money or change a payment.
 */
export type Stage = 'discover' | 'simulate' | 'read' | 'execute';

export interface OperationDefinition {
  stage: Stage;
  title: string;
  description: string;
  /** `{name}` in the path and, for GET, the query string fill the input. */
  http: { method: 'GET' | 'POST'; path: string; status: number };
  input: Schema;
  output: Schema;
  example: Record<string, unknown>;
}

export const paymentMethods = ['card', 'visa', 'mastercard', 'amex', 'mada', 'knet', 'benefit', 'omannet', 'naps', 'troy', 'meeza', 'apple_pay', 'google_pay', 'samsung_pay', 'stc_pay', 'urpay', 'wallet', 'tabby', 'tamara'] as const satisfies readonly PaymentMethod[];
export const paymentStatuses = ['requires_action', 'processing', 'authorized', 'succeeded', 'partially_refunded', 'refunded', 'voided', 'failed', 'canceled', 'expired', 'unknown'] as const satisfies readonly PaymentStatus[];
export const refundStatuses = ['pending', 'succeeded', 'failed', 'unknown'] as const satisfies readonly RefundStatus[];

const text = (description: string, extra: Schema = {}): Schema => ({ type: 'string', description, ...extra });
const flag = (description: string): Schema => ({ type: 'boolean', description });
const list = (items: Schema, description?: string): Schema => ({ type: 'array', items, ...(description ? { description } : {}) });
const strings = (description?: string) => list({ type: 'string' }, description);
const input = (properties: Record<string, Schema> = {}, required: string[] = []): Schema => ({ type: 'object', properties, ...(required.length > 0 ? { required } : {}), additionalProperties: false });
const output = (properties: Record<string, Schema>, required: string[] = Object.keys(properties)): Schema => ({ type: 'object', properties, required });

const amount: Schema = { type: 'integer', minimum: 1, description: 'Whole minor units: 15000 is SAR 150.00, and 15000 is KWD 15.000 (KWD, BHD, OMR, JOD, IQD, TND and LYD have three decimals).' };
const partAmount: Schema = { ...amount, description: 'Whole minor units. Everything that is left when omitted.' };
const currency = text('ISO 4217, for example SAR.', { pattern: '^[A-Z]{3}$' });
const country = text('ISO 3166-1 alpha-2, for example SA.', { pattern: '^[A-Z]{2}$' });
const reference = text('Your order number. The same reference with the same details never creates a second payment.', { minLength: 1, maxLength: 100 });
const provider = text('Provider id, for example moyasar.', { pattern: '^[a-z0-9-]{1,40}$' });
const paymentId = text('The payment id exactly as returned, for example tap:chg_123.', { minLength: 1, maxLength: 300 });
const url = (description: string) => text(description, { pattern: '^https?://', maxLength: 2000 });
const idempotencyKey = text('Names one attempt. A repeat with the same key returns the first result. Needed only to ask for a second, separate attempt.', { minLength: 1, maxLength: 200, pattern: '^[\\x21-\\x7e]+$' });
const approval = text('The token a person gave you after approval_required.', { minLength: 1, maxLength: 4000 });
const execution = { idempotencyKey, approval };
const customer: Schema = { ...input({ firstName: text('Given name.'), lastName: text('Family name.'), email: text('Email address.'), phone: text('E.164, for example +966501234567.'), registeredAt: text('When they became your customer, ISO 8601. For buy now, pay later.', { pattern: '^\\d{4}-\\d{2}-\\d{2}' }), paidOrders: { type: 'integer', minimum: 0, description: 'Orders they paid you for before.' } }), description: 'Some providers insist on parts of this; describe_provider says which.' };

const address: Schema = input({ line1: text('Street address.'), city: text('City.'), state: text('State or region.'), postalCode: text('Postal code.'), country });

const createFields: Record<string, Schema> = {
  amount, currency, reference,
  provider: text('Use this provider. When omitted, the configured routing chooses.', { pattern: '^[a-z0-9-]{1,40}$' }),
  paymentMethod: text('Only choose providers that accept this method.', { enum: paymentMethods }),
  country,
  returnUrl: url('Where the customer returns after paying. Most providers need it. Returning proves nothing: check with get_payment.'),
  cancelUrl: url('Where the customer returns after giving up.'),
  webhookUrl: url('For providers that take the webhook address with each payment.'),
  description: text('Shown to the customer by most providers.', { maxLength: 500 }),
  locale: text('Language of the payment page.', { enum: ['ar', 'en', 'tr'] }),
  capture: flag('false only reserves the money, for a later capture_payment. Default true.'),
  customer,
  billing: address, shipping: { ...address, description: 'Where the goods go. billing fills what is missing.' },
  items: { ...list(input({ name: text('What it is.', { minLength: 1 }), quantity: { type: 'integer', minimum: 1, description: 'How many.' }, unitAmount: { type: 'integer', minimum: 0, description: 'Whole minor units, for one.' }, reference: text('Your SKU.'), category: text('For example Electronics.'), url: url('Its page.'), imageUrl: url('Its picture.') }, ['name', 'quantity', 'unitAmount']), 'The order\'s lines. Buy-now-pay-later providers insist on them.'), maxItems: 200 },
  taxAmount: { type: 'integer', minimum: 0, description: 'The tax inside amount, in minor units.' }, shippingAmount: { type: 'integer', minimum: 0, description: 'The shipping inside amount, in minor units.' },
  saveCard: flag('Ask the provider to keep the card. The customer must have agreed.'),
  cardToken: text('A one-time token from the provider\'s own card fields in the customer\'s browser. Never a card number. Needs provider.', { pattern: '^[A-Za-z][\\w-]{7,199}$' }),
  cardForm: text('here: the provider\'s card form for your page, where it has one. Default page.', { enum: ['page', 'here'] }),
  providerOptions: { type: 'object', additionalProperties: true, description: 'Options only one provider knows, by provider id.' },
};

const problem: Schema = { type: 'object', description: 'What went wrong and what to do next: code, message, outcome, nextStep.' };
const payment: Schema = output({
  id: text('Keep this. It names the provider.'), provider: text('Provider id.'),
  status: text('Only succeeded means the money was taken. unknown: do not fulfil and do not charge again.', { enum: paymentStatuses }),
  transactionId: text('The provider\'s id for the money movement, once there is one.'),
  amount: { type: 'integer' }, currency: text('ISO 4217.'), amountRefunded: { type: 'integer' }, reference: text('Your order number.'),
  nextAction: { ...output({
    type: text('What the customer has to do.', { enum: ['redirect', 'form', 'widget'] }), url: text('Open it (redirect) or post the fields to it from the customer\'s browser (form).'),
    fields: { type: 'object', additionalProperties: { type: 'string' } }, scriptUrl: text('Load this script (widget).'), integrity: text('Its integrity hash.'), brands: text('Brands for the widget.'), form: text('Whose form it is, when not HyperPay\'s.'), settings: { type: 'object', additionalProperties: { type: 'string' }, description: 'What that form is started with.' },
  }, ['type']), description: 'Give this to the customer. Nobody else can finish the payment.' },
  failure: output({ code: text('Reason.'), reason: text('Why a card was refused, the same for every provider. refused: nothing more is known or should be said.', { enum: ['insufficient_funds', 'expired_card', 'wrong_details', 'limit', 'not_allowed', 'authentication', 'refused'] }), providerCode: text('The provider\'s own code.'), message: text('For people.') }, ['code', 'message']),
  savedCard: output({ token: text('Only this provider can charge it.'), brand: text('Card brand.'), last4: text('Last four digits.') }, ['token']),
  replayed: flag('True when this is the result of an earlier, identical request. Nothing new happened.'),
  auditId: text('Entry in the audit log.'),
}, ['id', 'provider', 'status']);
const refund: Schema = output({
  id: text('Refund id.'), provider: text('Provider id.'), paymentId: text('The payment it belongs to.'), status: text('Only succeeded means the money went back.', { enum: refundStatuses }),
  amount: { type: 'integer' }, currency: text('ISO 4217.'), replayed: flag('True when this is the result of an earlier, identical request.'), auditId: text('Entry in the audit log.'),
}, ['id', 'provider', 'paymentId', 'status']);
const policy: Schema = {
  ...output({ decision: text('What would happen if you executed this now.', { enum: ['allowed', 'approval_required', 'denied'] }), reason: text('Why.'), approvalRequest: text('Give this to a person, who can approve it with `bridrail-fintech approve`.') }, ['decision']),
  description: 'Whether you may do it.',
};
const providerSummary: Record<string, Schema> = {
  id: text('Use this as "provider".'), name: text('Name.'), configured: flag('Whether its credentials are set here.'), countries: strings('Where it signs merchants.'), currencies: strings(),
  paymentMethods: strings(), operations: strings('What the connector can do.'), requires: strings('Fields it insists on with every payment. "a|b" means either.'),
  verification: text('fixtures: only tested against prepared answers. sandbox or production: evidence is recorded.', { enum: ['fixtures', 'sandbox', 'production', 'custom'] }),
};

const definitions = {
  list_providers: {
    stage: 'discover', title: 'List payment providers', http: { method: 'GET', path: '/v1/providers', status: 200 },
    description: 'Find providers by country, currency, payment method or ability. Start here. Contacts nobody.',
    input: input({ country, currency, paymentMethod: text('Only providers that accept this method.', { enum: paymentMethods }), operation: text('Only providers that can do this.', { enum: ['capture', 'void', 'refund', 'chargeSavedCard'] }), configured: flag('true: only those with credentials set here.') }),
    output: output({ providers: list(output(providerSummary)) }), example: { country: 'SA', paymentMethod: 'mada' },
  },
  describe_provider: {
    stage: 'discover', title: 'Describe one provider', http: { method: 'GET', path: '/v1/providers/{provider}', status: 200 },
    description: 'Everything about one provider: credentials it needs (names, never values), required fields, checkout type, limits and known gaps. Replaces reading its documentation. Contacts nobody.',
    input: input({ provider }, ['provider']),
    output: output({
      ...providerSummary, checkout: text('How the customer pays.', { enum: ['redirect', 'form', 'widget'] }), authorize: flag('Can reserve now and capture later.'), needsCapture: flag('Always ends as authorized: capture_payment takes the money.'), partialCapture: flag('Can capture part.'), partialRefund: flag('Can refund part.'),
      saveCard: flag('Can keep a card.'), cardFields: { ...output({ wallets: strings('Wallets it can show a button for.'), how: text('token: makes a cardToken for create_payment. widget: create_payment with cardForm here opens it.', { enum: ['token', 'widget'] }), settings: { type: 'object', additionalProperties: { type: 'string' } } }, ['how', 'settings']), description: 'The provider\'s card form for your page, when it is set up. For the browser; nothing in it is secret.' }, webhook: { type: 'object' }, credentials: list(output({ name: text('Name.'), variable: text('Environment variable that sets it.'), required: flag('Needed.'), description: text('What it is and where to find it.'), values: strings() }, ['name', 'variable', 'required', 'description'])),
      limitations: strings(), documentation: text('The provider\'s documentation.'),
    }, [...Object.keys(providerSummary), 'checkout', 'credentials', 'limitations']), example: { provider: 'moyasar' },
  },
  check_configuration: {
    stage: 'discover', title: 'Check configuration and permissions', http: { method: 'GET', path: '/v1/configuration', status: 200 },
    description: 'Which providers are ready, which credentials are missing, whether this is sandbox or production, and what you are allowed to do. Checks presence and shape only; contacts nobody and never shows a value.',
    input: input({ provider }),
    output: output({
      environment: text('Real money only moves in production.', { enum: ['sandbox', 'production'] }), ready: flag('At least one provider can be used.'),
      providers: list(output({ provider: text('Provider id.'), ready: flag('Credentials are present and well formed.'), missing: strings('Environment variables to set.'), problem: text('What is wrong.') }, ['provider', 'ready'])),
      permissions: output({ caller: text('The grant you act under.'), operations: strings('What you may call.'), providers: strings('Providers you may use; all when absent.'), referencePrefix: text('Your references must start with this.'), limits: { type: 'object', description: 'Per currency, in minor units. "day" is the UTC day.' }, approvalAbove: { type: 'object', description: 'Above these amounts a person must approve.' }, production: flag('May execute in production.'), expiresAt: text('When the grant ends.') }, ['caller', 'operations', 'production']),
    }), example: {},
  },
  simulate_payment: {
    stage: 'simulate', title: 'Simulate a payment', http: { method: 'POST', path: '/v1/simulations', status: 200 },
    description: 'What create_payment would do with the same input: validation, provider choice with a reason for each one ruled out, fees from configured rates, your permission, and the request that would be sent. Contacts nobody. Always run this first.',
    input: input({ ...createFields, idempotencyKey }, ['amount', 'currency', 'reference']),
    output: output({
      accepted: flag('Whether the payment would be sent.'), environment: text('sandbox or production.', { enum: ['sandbox', 'production'] }), provider: text('The provider that would be used.'), checkout: text('How the customer would pay.', { enum: ['redirect', 'form', 'widget'] }),
      route: output({ candidates: strings('In the order they would be tried.'), excluded: list(output({ provider: text('Provider id.'), reason: text('Why not.') })), rule: text('The routing rule that applied.'), strategy: text('How candidates were ordered.') }, ['candidates', 'excluded', 'strategy']),
      fees: list(output({ provider: text('Provider id.'), amount: { type: 'integer' }, currency: text('ISO 4217.') })), feesNote: text('Where the figures come from.'), wouldSend: { type: 'object', description: 'Method, address and body, without headers or secrets.' }, afterCheckout: text('What is left to do once the customer has paid.'), ifNoAnswer: text('What happens if the provider never answers.'), policy, problem,
    }, ['accepted', 'environment', 'route', 'fees', 'feesNote', 'policy']),
    example: { amount: 15000, currency: 'SAR', reference: 'order_123', returnUrl: 'https://shop.example/return' },
  },
  simulate_change: {
    stage: 'read', title: 'Simulate a capture, void or refund', http: { method: 'POST', path: '/v1/payments/{paymentId}/simulations', status: 200 },
    description: 'Whether capture_payment, void_payment or refund_payment would be accepted, for how much, and whether you may. Reads the payment from the provider; changes nothing.',
    input: input({ change: text('What to simulate.', { enum: ['capture', 'void', 'refund'] }), paymentId, amount: partAmount, currency, idempotencyKey }, ['change', 'paymentId']),
    output: output({ accepted: flag('Whether the change would be sent.'), amount: { type: 'integer' }, currency: text('ISO 4217.'), payment, policy, problem }, ['accepted', 'policy']),
    example: { change: 'refund', paymentId: 'tap:chg_123', amount: 5000 },
  },
  create_payment: {
    stage: 'execute', title: 'Create a payment', http: { method: 'POST', path: '/v1/payments', status: 201 },
    description: 'Creates a payment with the provider. The customer then finishes it through nextAction; card data never passes through here. Simulate first. After ambiguous_outcome never repeat: use find_payment.',
    input: input({ ...createFields, ...execution }, ['amount', 'currency', 'reference']), output: payment,
    example: { amount: 15000, currency: 'SAR', reference: 'order_123', returnUrl: 'https://shop.example/return' },
  },
  get_payment: {
    stage: 'read', title: 'Get a payment', http: { method: 'GET', path: '/v1/payments/{paymentId}', status: 200 },
    description: 'The provider\'s current answer about a payment. The only proof that it was paid.',
    input: input({ paymentId }, ['paymentId']), output: payment, example: { paymentId: 'tap:chg_123' },
  },
  find_payment: {
    stage: 'read', title: 'Find a payment by reference', http: { method: 'GET', path: '/v1/payments', status: 200 },
    description: 'Settles an ambiguous create: asks the provider whether a payment with this reference exists. "found: false" means the provider knows of none.',
    input: input({ provider, reference }, ['provider', 'reference']), output: output({ found: flag('Whether there is one.'), payment }, ['found']), example: { provider: 'tap', reference: 'order_123' },
  },
  capture_payment: {
    stage: 'execute', title: 'Capture reserved money', http: { method: 'POST', path: '/v1/payments/{paymentId}/capture', status: 200 },
    description: 'Takes money reserved with capture: false.',
    input: input({ paymentId, amount: partAmount, currency, ...execution }, ['paymentId']), output: payment, example: { paymentId: 'tap:auth_123' },
  },
  void_payment: {
    stage: 'execute', title: 'Release reserved money', http: { method: 'POST', path: '/v1/payments/{paymentId}/void', status: 200 },
    description: 'Releases reserved money, or cancels a payment the provider has not settled yet.',
    input: input({ paymentId, ...execution }, ['paymentId']), output: payment, example: { paymentId: 'tap:auth_123' },
  },
  refund_payment: {
    stage: 'execute', title: 'Refund a payment', http: { method: 'POST', path: '/v1/payments/{paymentId}/refunds', status: 201 },
    description: 'Returns money to the customer. An identical request within 24 hours returns the first refund; for a second equal refund pass a new idempotencyKey. All refunds of a payment together never return more than was paid. After ambiguous_outcome the refund counts as made until a person has settled it.',
    input: input({ paymentId, amount: partAmount, currency, reason: text('For your records and the provider.', { maxLength: 200 }), ...execution }, ['paymentId']), output: refund, example: { paymentId: 'tap:chg_123', amount: 5000 },
  },
  get_refund: {
    stage: 'read', title: 'Get a refund', http: { method: 'GET', path: '/v1/payments/{paymentId}/refunds/{refundId}', status: 200 },
    description: 'The provider\'s current answer about a refund of this payment.',
    input: input({ paymentId, refundId: text('The refund id as returned.', { minLength: 1, maxLength: 300 }) }, ['paymentId', 'refundId']), output: refund, example: { paymentId: 'tap:chg_123', refundId: 'tap:re_456' },
  },
  charge_saved_card: {
    stage: 'execute', title: 'Charge a saved card', http: { method: 'POST', path: '/v1/saved-card-charges', status: 201 },
    description: 'Charges a card the customer agreed to keep, without the customer present.',
    input: input({ token: text('savedCard.token, exactly as returned.', { minLength: 1, maxLength: 500 }), amount, currency, reference, description: text('Shown to the customer by most providers.', { maxLength: 500 }), returnUrl: url('For providers that may still ask the customer.'), customer, ...execution }, ['token', 'amount', 'currency', 'reference']),
    output: payment, example: { token: 'tap:card_123', amount: 15000, currency: 'SAR', reference: 'renewal_7' },
  },
  reconcile_payments: {
    stage: 'read', title: 'Reconcile payments', http: { method: 'POST', path: '/v1/reconciliations', status: 200 },
    description: 'Compares what you recorded with what the providers say now, for up to 50 payments. Changes nothing.',
    input: input({ payments: { ...list({ ...input({ paymentId, amount, currency, status: text('The status you recorded.', { enum: paymentStatuses }) }, ['paymentId', 'amount', 'currency']) }, 'What you recorded.'), maxItems: 50 } }, ['payments']),
    output: output({
      matched: { type: 'integer' }, mismatched: { type: 'integer' }, unresolved: { type: 'integer' },
      results: list(output({ paymentId: text('Payment id.'), result: text('unresolved: the provider could not say.', { enum: ['matched', 'mismatched', 'unresolved'] }), differences: list(output({ field: text('Field.'), recorded: {}, provider: {} }, ['field'])), problem }, ['paymentId', 'result', 'differences'])),
    }), example: { payments: [{ paymentId: 'tap:chg_123', amount: 15000, currency: 'SAR', status: 'succeeded' }] },
  },
} as const satisfies Record<string, OperationDefinition>;

export type OperationName = keyof typeof definitions;
export const operations: Readonly<Record<OperationName, OperationDefinition>> = definitions;
export const operationNames = Object.keys(definitions) as OperationName[];

export function isOperation(name: string): name is OperationName {
  return Object.hasOwn(definitions, name);
}

/** The HTTP status of each error, on every surface that has one. */
export const errorStatus: Readonly<Record<PaymentErrorCode, number>> = {
  invalid_request: 400, invalid_webhook: 401, declined: 402, permission_denied: 403, limit_exceeded: 403, approval_required: 403, not_found: 404,
  idempotency_conflict: 409, idempotency_in_progress: 409, unsupported_operation: 422, no_route: 422, rate_limited: 429, configuration_error: 500,
  authentication_error: 502, provider_error: 502, provider_unavailable: 503, ambiguous_outcome: 504,
};
