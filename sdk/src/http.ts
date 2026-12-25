import { PaymentError } from './errors.ts';

// Adapted from @rawasi/payments (MIT, Rawasi contributors), src/http.ts: reworked so that every failure
// says whether the provider may have acted on the request.

export interface HttpRequest {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  url: string;
  headers?: Record<string, string>;
  /** An object, or JSON text when the exact bytes are signed. */
  json?: unknown;
  form?: Record<string, string | undefined>;
  /** True when the provider changes something. No answer is then ambiguous instead of retryable. */
  mutation?: boolean;
  /** What a simulation shows as the body, where the body itself is encrypted. Never sent. */
  shown?: unknown;
}

export interface HttpResponse {
  status: number;
  ok: boolean;
  /** The parsed JSON object, or `{}`. */
  body: Record<string, any>;
}

export interface HttpOptions {
  fetch: typeof fetch;
  timeoutMs: number;
  provider: string;
  operation: string;
}

/** Failures before a request could have reached the provider. */
const NOT_SENT = new Set([
  'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT',
  'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

function errorCodeOf(error: unknown): string | undefined {
  for (let e = error, depth = 0; e && depth < 4; e = (e as { cause?: unknown }).cause, depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return undefined;
}

export async function sendHttp(request: HttpRequest, options: HttpOptions): Promise<HttpResponse> {
  const { provider, operation } = options;
  const mutation = request.mutation === true;
  const details = { provider, operation };

  let body: string | undefined;
  const headers: Record<string, string> = { accept: 'application/json', ...request.headers };
  if (request.json !== undefined) {
    body = typeof request.json === 'string' ? request.json : JSON.stringify(request.json);
    headers['content-type'] ??= 'application/json';
  } else if (request.form) {
    const form = new URLSearchParams();
    for (const [key, value] of Object.entries(request.form)) if (value !== undefined) form.set(key, value);
    body = form.toString();
    headers['content-type'] ??= 'application/x-www-form-urlencoded';
  }

  const noAnswer = (what: string, extra: { httpStatus?: number; cause?: unknown } = {}) =>
    mutation
      ? new PaymentError('ambiguous_outcome', `${provider} ${what}; the ${operation} may or may not have happened`, { ...details, ...extra, outcome: 'unknown' })
      : new PaymentError('provider_unavailable', `${provider} ${what}`, { ...details, ...extra });

  let response: Response;
  let text: string;
  try {
    // Redirects are not followed: they would carry credentials to an address nobody configured.
    response = await options.fetch(request.url, {
      method: request.method ?? (body === undefined ? 'GET' : 'POST'),
      headers,
      ...(body === undefined ? {} : { body }),
      redirect: 'manual',
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    text = await response.text();
  } catch (error) {
    const code = errorCodeOf(error);
    if (code !== undefined && NOT_SENT.has(code)) {
      throw new PaymentError('provider_unavailable', `${provider} could not be reached (${code})`, { ...details, cause: error });
    }
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    throw noAnswer(timedOut ? `did not answer within ${options.timeoutMs} ms` : 'closed the connection without an answer', { cause: error });
  }

  const { status } = response;
  if (status === 401 || status === 403) {
    throw new PaymentError('authentication_error', `${provider} refused the credentials (HTTP ${status})`, { ...details, httpStatus: status });
  }
  if (status === 429) {
    const seconds = Number(response.headers.get('retry-after'));
    throw new PaymentError('rate_limited', `${provider} is rate limiting requests`, {
      ...details, httpStatus: status, ...(seconds > 0 ? { retryAfterMs: seconds * 1000 } : {}),
    });
  }
  if (status >= 500 || status === 408) throw noAnswer(`failed with HTTP ${status}`, { httpStatus: status });
  if (status >= 300 && status < 400) throw noAnswer(`answered with an unexpected redirect (HTTP ${status})`, { httpStatus: status });

  let parsed: unknown;
  try {
    parsed = text === '' ? {} : JSON.parse(text);
  } catch {
    if (response.ok) throw noAnswer('answered with something that is not JSON', { httpStatus: status });
    parsed = {};
  }
  const record = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, any>) : { data: parsed };
  return { status, ok: response.ok, body: record };
}
