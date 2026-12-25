/** Stable error codes. Adding one is a minor release; renaming or removing one is a major release. */
export type PaymentErrorCode =
  | 'configuration_error'
  | 'authentication_error'
  | 'invalid_request'
  | 'unsupported_operation'
  | 'no_route'
  | 'not_found'
  | 'declined'
  | 'rate_limited'
  | 'provider_unavailable'
  | 'provider_error'
  | 'ambiguous_outcome'
  | 'invalid_webhook'
  | 'permission_denied'
  | 'limit_exceeded'
  | 'approval_required'
  | 'idempotency_conflict'
  | 'idempotency_in_progress';

/**
 * Whether the provider may have acted on the request.
 * `not_processed`: it certainly did not, so trying again cannot charge twice.
 * `unknown`: it may have. Ask what happened before doing anything else.
 */
export type RequestOutcome = 'not_processed' | 'unknown';

export interface PaymentErrorDetails {
  provider?: string;
  operation?: string;
  outcome?: RequestOutcome;
  retryAfterMs?: number;
  httpStatus?: number;
  providerCode?: string;
  /** Request fields the provider needs and did not get. */
  missing?: string[];
  /** For `approval_required`: what a person passes to `bridrail-fintech approve`. */
  approvalRequest?: string;
  /** One entry for every provider that was tried or ruled out. Absent when just one was tried: then this is its own error. */
  attempts?: { provider: string; reason: string }[];
  cause?: unknown;
}

/** What to do next, in words an agent or a tired developer can act on. */
const NEXT_STEP: Record<PaymentErrorCode, string> = {
  configuration_error: 'Fix the configuration named in the message. Nothing was sent.',
  authentication_error: 'The provider refused the credentials. A person has to correct them; retrying will not help.',
  invalid_request: 'Correct the request as the message says, then send it again. No money moved.',
  unsupported_operation: 'This provider cannot do that. Use describe_provider to see what it can do, or choose another provider.',
  no_route: 'No configured provider takes this payment. "attempts" gives the reason for each one.',
  not_found: 'Check the id. Use it exactly as it was returned.',
  declined: 'The payment was refused. Do not repeat it unchanged; the customer can try another card.',
  rate_limited: 'Nothing was processed. Wait, then send the same request again.',
  provider_unavailable: 'Nothing was processed. Sending the same request again is safe.',
  provider_error: 'The provider gave an answer that could not be read. Check the payment with get_payment before you do anything else.',
  ambiguous_outcome: 'The money may have moved. Do NOT repeat this or use another provider. Use find_payment or get_payment; if that settles nothing, a person has to check the provider\'s dashboard.',
  invalid_webhook: 'This webhook is not genuine. Ignore its content.',
  permission_denied: 'You are not allowed to do this. Do not look for a way around it; tell the person you work for.',
  limit_exceeded: 'This is over your spending limit. Do not split it into smaller payments; tell the person you work for.',
  approval_required: 'A person has to approve this. Give them "approvalRequest", which they pass to `bridrail-fintech approve`. Then send the same request with "approval" set to the token they give you.',
  idempotency_conflict: 'This key already stands for a different request. For a new attempt, use a new idempotencyKey.',
  idempotency_in_progress: 'The same request is still running. Wait, then send it again unchanged to get its result. If this does not end, it was cut off midway: treat it like ambiguous_outcome.',
};

export class PaymentError extends Error {
  readonly code: PaymentErrorCode;
  readonly provider: string | undefined;
  readonly operation: string | undefined;
  readonly outcome: RequestOutcome;
  readonly httpStatus: number | undefined;
  readonly providerCode: string | undefined;
  readonly retryAfterMs: number | undefined;
  readonly missing: string[] | undefined;
  readonly approvalRequest: string | undefined;
  readonly attempts: { provider: string; reason: string }[] | undefined;

  constructor(code: PaymentErrorCode, message: string, details: PaymentErrorDetails = {}) {
    super(message, details.cause === undefined ? undefined : { cause: details.cause });
    this.name = 'PaymentError';
    this.code = code;
    this.provider = details.provider;
    this.operation = details.operation;
    this.outcome = details.outcome ?? (code === 'ambiguous_outcome' ? 'unknown' : 'not_processed');
    this.httpStatus = details.httpStatus;
    this.providerCode = details.providerCode;
    this.retryAfterMs = details.retryAfterMs;
    this.missing = details.missing;
    this.approvalRequest = details.approvalRequest;
    this.attempts = details.attempts;
  }

  /** True when sending the same request again cannot charge twice and might work. */
  get retryable(): boolean {
    return this.outcome === 'not_processed' && (this.code === 'rate_limited' || this.code === 'provider_unavailable');
  }

  get nextStep(): string {
    return NEXT_STEP[this.code];
  }

  toJSON(): Record<string, unknown> {
    const { code, message, provider, operation, outcome, retryable, nextStep, httpStatus, providerCode, missing, approvalRequest, attempts } = this;
    return { code, message, provider, operation, outcome, retryable, nextStep, httpStatus, providerCode, missing, approvalRequest, attempts };
  }
}

export function isPaymentError(error: unknown): error is PaymentError {
  return error instanceof PaymentError;
}
