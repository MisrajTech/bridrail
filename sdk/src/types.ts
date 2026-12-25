import type { HttpRequest, HttpResponse } from './http.ts';
import type { ProviderOptions } from './connector-options.ts';
import type { PaymentError, PaymentErrorCode } from './errors.ts';

export type Environment = 'sandbox' | 'production';

/**
 * `requires_action`: the customer has something to do (see `nextAction`).
 * `processing`: the provider is working on it or holding it for review.
 * `authorized`: money is reserved, not taken.
 * `succeeded`: money is taken.
 * `unknown`: the provider answered with something this library cannot read safely. Do not fulfil the
 * order and do not charge again; ask the provider.
 */
export type PaymentStatus =
  | 'requires_action' | 'processing' | 'authorized' | 'succeeded'
  | 'partially_refunded' | 'refunded' | 'voided'
  | 'failed' | 'canceled' | 'expired' | 'unknown';

export type RefundStatus = 'pending' | 'succeeded' | 'failed' | 'unknown';

/** Schemes and wallets, kept apart from the providers that accept them. */
export type PaymentMethod =
  | 'card' | 'visa' | 'mastercard' | 'amex' | 'mada' | 'knet' | 'benefit' | 'omannet' | 'naps' | 'troy' | 'meeza'
  | 'apple_pay' | 'google_pay' | 'samsung_pay' | 'stc_pay' | 'urpay' | 'wallet'
  /** Buy now, pay later. */
  | 'tabby' | 'tamara';

export interface Customer {
  firstName?: string;
  lastName?: string;
  email?: string;
  /** E.164, for example `+966501234567`. */
  phone?: string;
  /** When they became your customer, ISO 8601. Buy-now-pay-later providers weigh it. */
  registeredAt?: string;
  /** Orders they have paid you for before. */
  paidOrders?: number;
}

/** One line of the order. Buy-now-pay-later providers insist on them. */
export interface Item {
  name: string;
  quantity: number;
  /** Whole minor units, for one. */
  unitAmount: number;
  /** Your SKU. */
  reference?: string;
  category?: string;
  url?: string;
  imageUrl?: string;
}

export interface Address {
  line1?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  /** ISO 3166-1 alpha-2, for example `SA`. */
  country?: string;
}

export interface CreatePaymentRequest {
  /** Whole minor units: `15000` is SAR 150.00 and `15000` is KWD 15.000. See `currencyDigits`. */
  amount: number;
  /** ISO 4217. */
  currency: string;
  /** Your order or invoice number. Every provider returns it, so it is the key to match webhooks on. */
  reference: string;
  description?: string;
  /** Where the customer's browser returns. Coming back proves nothing: call `retrieve`. */
  returnUrl?: string;
  cancelUrl?: string;
  /** Used by providers that take the webhook address with each payment. */
  webhookUrl?: string;
  locale?: 'ar' | 'en' | 'tr';
  /** Where the merchant account settles. Only used to choose a provider. */
  country?: string;
  /**
   * Only choose providers that accept this method. Where the provider allows it (`capabilities.offersOnly`)
   * its page shows nothing else; elsewhere the page shows it among the account's other methods.
   */
  paymentMethod?: PaymentMethod;
  /** `false` reserves the money for a later `capture`. */
  capture?: boolean;
  customer?: Customer;
  billing?: Address;
  /** Where the goods go. `billing` fills what is missing. */
  shipping?: Address;
  items?: Item[];
  /** Parts of `amount`, in whole minor units. */
  taxAmount?: number;
  shippingAmount?: number;
  /** Ask the provider to keep the card. The customer must agree first. */
  saveCard?: boolean;
  /**
   * A one-time token that the provider's own card fields made in the customer's browser. The card itself never comes
   * here. It belongs to one provider, so `provider` has to name it. See `describe(provider).cardFields`.
   */
  cardToken?: string;
  /** `here` asks for the provider's card form in your page, where it has one that opens after the payment is created. */
  cardForm?: 'page' | 'here';
  /** Skip routing and use this provider. */
  provider?: string;
  /** The same key returns the first result instead of creating a second payment. */
  idempotencyKey?: string;
  /** Options only one provider understands, by provider id. The others ignore them. */
  providerOptions?: ProviderOptions;
}

export type NextAction =
  | { type: 'redirect'; url: string }
  /** Render hidden fields and POST them from the customer's browser. */
  | { type: 'form'; url: string; fields: Record<string, string> }
  /** Load the provider's card form into your page. Card data goes to the provider, not to you. */
  | {
      type: 'widget'; scriptUrl: string; integrity?: string; brands: string;
      /** Whose form it is, when it is not HyperPay's. */
      form?: string;
      /** What that form is started with. Nothing in it is secret. */
      settings?: Record<string, string>;
    };

/**
 * Why a card or a customer was refused, the same for every provider. `refused` is all that is known, or all that should be
 * said: a bank's suspicion, or a card that was reported lost, is not for the page.
 */
export type DeclineReason = 'insufficient_funds' | 'expired_card' | 'wrong_details' | 'limit' | 'not_allowed' | 'authentication' | 'refused';

export interface Failure {
  code: PaymentErrorCode;
  /** Set on refused payments, from the provider's code and words. */
  reason?: DeclineReason;
  providerCode?: string;
  message: string;
}

/** A card a customer agreed to keep. Only the provider that issued `token` can charge it. */
export interface SavedCard {
  token: string;
  brand?: string;
  last4?: string;
}

/** What a connector returns. Ids are the provider's own; the client adds the provider prefix. */
export interface ProviderPayment {
  id: string;
  /** The provider's id for the money movement, once there is one. Capture, void and refund use it. */
  transactionId?: string | undefined;
  status: PaymentStatus;
  amount?: number | undefined;
  currency?: string | undefined;
  amountRefunded?: number | undefined;
  reference?: string | undefined;
  nextAction?: NextAction | undefined;
  failure?: Failure | undefined;
  savedCard?: SavedCard | undefined;
  raw: unknown;
}

export interface Payment extends ProviderPayment {
  provider: string;
  /** The provider's answer as received. Not enumerable, so logging a payment does not print it. */
  readonly raw: unknown;
}

export interface ProviderRefund {
  id: string;
  /** The payment it belongs to, as the provider says it. The connector's own id: either one of the payment. */
  paymentId?: string | undefined;
  status: RefundStatus;
  amount?: number | undefined;
  currency?: string | undefined;
  raw: unknown;
}

export interface Refund extends ProviderRefund {
  provider: string;
  paymentId: string;
}

export interface AmountRequest {
  /** Whole minor units. The full remaining amount when left out. */
  amount?: number | undefined;
  currency?: string | undefined;
  idempotencyKey?: string | undefined;
}

export interface RefundRequest extends AmountRequest {
  /** `payment.id` or `payment.transactionId`. */
  paymentId: string;
  reason?: string;
}

export interface ChargeSavedCardRequest {
  token: string;
  amount: number;
  currency: string;
  reference: string;
  description?: string;
  returnUrl?: string;
  customer?: Customer;
  idempotencyKey?: string;
}

export type WebhookEventType =
  | 'payment.succeeded' | 'payment.authorized' | 'payment.pending' | 'payment.failed' | 'payment.canceled'
  | 'payment.expired' | 'payment.voided' | 'payment.refunded' | 'payment.unknown'
  | 'refund.succeeded' | 'refund.pending' | 'refund.failed' | 'refund.unknown'
  /** Genuine, but not about a payment or refund. Answer 200 and do nothing. */
  | 'other';

export interface ProviderEvent {
  /** Stable across redeliveries of the same event, and signed if anything is. Empty when the webhook names none. */
  id: string;
  payment?: ProviderPayment;
  refund?: ProviderRefund;
  raw: unknown;
}

export interface WebhookEvent {
  id: string;
  type: WebhookEventType;
  provider: string;
  payment?: Payment;
  refund?: Refund;
  readonly raw: unknown;
}

export interface WebhookInput {
  /** The body exactly as it arrived. Parsing and re-serialising it breaks signatures. */
  body: string | Uint8Array;
  headers: Headers | Record<string, string | string[] | undefined>;
  /** The request URL or its query string. Paymob signs in the query. */
  url?: string;
  /** Needed when more than one provider is configured. */
  provider?: string;
}

/** `WebhookInput` after the client has normalised it. */
export interface RawWebhook {
  body: string;
  header(name: string): string | undefined;
  query: URLSearchParams;
}

export interface CredentialField {
  name: string;
  description: string;
  required?: boolean;
  /** Redacted wherever it could be printed. Defaults to true. */
  secret?: boolean;
  /** The generic name that `credentials.apiKey` and `PAYMENT_API_KEY` fill in. */
  primary?: boolean;
  /** Allowed values, for fields such as a region. */
  values?: readonly string[];
}

/** A card form that the provider draws and that you may place in your page. */
export interface CardFields {
  /** `token`: before the payment, it makes a `cardToken` for `create`. `widget`: `create` with `cardForm: 'here'` opens it. */
  how: 'token' | 'widget';
  /** What the form is started with, such as the public key. Meant for the browser. */
  settings: Record<string, string>;
  /** Wallets that the same form can show a button for. */
  wallets?: readonly PaymentMethod[];
}

export type Operation =
  | 'create' | 'retrieve' | 'findByReference' | 'capture' | 'void' | 'refund' | 'retrieveRefund' | 'chargeSavedCard' | 'verifyWebhook';

export interface Capabilities {
  checkout: NextAction['type'];
  /** ISO 3166-1 alpha-2 countries where the provider signs merchants. */
  countries: readonly string[];
  currencies: readonly string[];
  paymentMethods: readonly PaymentMethod[];
  /** Methods the provider's page can be limited to. */
  offersOnly?: readonly PaymentMethod[];
  /** `create({ capture: false })`. */
  authorize?: boolean;
  /** The customer's approval only reserves the money, whatever `capture` says. Call `capture` to take it. */
  needsCapture?: boolean;
  partialCapture?: boolean;
  partialRefund?: boolean;
  /**
   * `false`: a payment that was refunded still looks paid when this provider is asked. The refunds that this library made or
   * heard of are added from the `store`; one made in the provider's dashboard is only known if its webhook came here.
   */
  reportsRefunds?: boolean;
  /** `create({ saveCard: true })`. */
  saveCard?: boolean;
  /** Operations where the provider itself ignores a repeat carrying the same key. */
  idempotent?: readonly Operation[];
  webhook: {
    /** What proves a webhook is genuine. `confirmed`: the provider is asked again before it is believed. */
    verification: 'signature' | 'encryption' | 'shared_secret_and_confirmed';
    /** Whether the address travels with each payment or is set in the provider's dashboard. */
    registration: 'per_payment' | 'dashboard';
    /** What the provider wants to read back, when any 200 is not enough. */
    answer?: unknown;
  };
}

export type ResolvedCreateRequest = CreatePaymentRequest & { capture: boolean; idempotencyKey: string };

export interface ResolvedAmountRequest {
  /** The connector's own id, as it returned it. */
  id: string;
  amount: number;
  currency: string;
  /** What the provider said about the payment just before this call. */
  payment: ProviderPayment;
  reason?: string | undefined;
  idempotencyKey: string;
}

export interface ConnectorContext {
  readonly credentials: Readonly<Record<string, string>>;
  readonly environment: Environment;
  http(request: HttpRequest): Promise<HttpResponse>;
  /** An error for an answer that refused the request. Secrets are scrubbed from the message. */
  fail(response: HttpResponse | undefined, message: string, options?: { code?: PaymentErrorCode; providerCode?: string | undefined; outcome?: 'unknown' | 'not_processed' }): PaymentError;
  now(): number;
}

/**
 * One provider. Everything specific to it lives behind this interface: add a connector without
 * touching the client, the router or another connector.
 */
export interface Connector {
  readonly id: string;
  readonly name: string;
  readonly credentials: readonly CredentialField[];
  readonly capabilities: Capabilities;
  /** Request fields the provider insists on. `a|b` means either one. */
  readonly requires?: readonly string[];
  /** The provider's own card fields for the browser, when these credentials allow them. */
  cardFields?(credentials: Readonly<Record<string, string>>, environment: Environment): CardFields | undefined;
  /** A reason to refuse these credentials here, such as a live key in the sandbox. */
  checkCredentials?(credentials: Readonly<Record<string, string>>, environment: Environment): string | undefined;
  /** A reason this provider cannot take this request, beyond what `capabilities` can say. */
  checkRequest?(request: CreatePaymentRequest, credentials: Readonly<Record<string, string>>, environment: Environment): string | undefined;
  create(request: ResolvedCreateRequest, context: ConnectorContext): Promise<ProviderPayment>;
  retrieve(id: string, context: ConnectorContext): Promise<ProviderPayment>;
  /** Used to settle an ambiguous `create`. Undefined when there is no such payment. */
  findByReference?(reference: string, context: ConnectorContext): Promise<ProviderPayment | undefined>;
  capture?(request: ResolvedAmountRequest, context: ConnectorContext): Promise<ProviderPayment>;
  void?(request: ResolvedAmountRequest, context: ConnectorContext): Promise<ProviderPayment>;
  refund?(request: ResolvedAmountRequest, context: ConnectorContext): Promise<ProviderRefund>;
  retrieveRefund?(id: string, context: ConnectorContext): Promise<ProviderRefund>;
  chargeSavedCard?(request: ChargeSavedCardRequest & { idempotencyKey: string }, context: ConnectorContext): Promise<ProviderPayment>;
  /** Throws `invalid_webhook` unless the webhook is genuine. */
  verifyWebhook?(webhook: RawWebhook, context: ConnectorContext): Promise<ProviderEvent>;
}

/** Emitted after every call to a provider. Holds no bodies, credentials or customer data. */
export interface TraceEvent {
  provider: string;
  operation: Operation;
  durationMs: number;
  ok: boolean;
  attempt: number;
  errorCode?: PaymentErrorCode;
  reference?: string;
}
