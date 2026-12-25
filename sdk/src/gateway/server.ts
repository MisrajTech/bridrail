import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Payments } from '../client.ts';
import { errorStatus, operationNames, operations, type OperationName } from '../contract.ts';
import { Engine } from '../engine.ts';
import { PaymentError } from '../errors.ts';
import type { StateStore } from '../idempotency.ts';
import { httpProblem, McpServer } from '../mcp.ts';
import { OPERATOR, type Grant, type Policy } from '../policy.ts';
import type { AuditLog } from '../audit.ts';
import { fromText, hmacHex, isObject, sameSecret, type Json } from '../util.ts';

export interface GatewayOptions {
  payments: Payments;
  /** For your own backend: everything is allowed. Sent as `Authorization: Bearer …`. At least 16 characters. */
  apiKey: string;
  /** Other callers, each with a key and limits of its own. Needs `audit`. */
  policy?: Policy | undefined;
  /** Idempotency records and spending counters. In memory unless you pass a durable one. */
  state?: StateStore;
  audit?: AuditLog;
  /**
   * Websites whose pages may call the gateway from a browser, such as an internal dashboard. None by default; programs send
   * no `Origin`. A key in a page can be read by whoever opens it, so give such a page a grant of its own and never `apiKey`.
   */
  allowedOrigins?: string[];
  /** Where verified webhooks are sent on, in the shared form. */
  webhookForward?: { url: string; secret: string } | undefined;
  /** Adds `GET /metrics` for the operator. Pass the text of `createMetrics()`. */
  metrics?: () => string;
  /**
   * Requests a minute for each caller of the policy, 600 by default, and a tenth of that for each address that sends no
   * valid key. Your own backend's key is not limited. Counted in this process.
   */
  requestsPerMinute?: number;
  /** Largest request body, in bytes. */
  maxBodyBytes?: number;
  fetch?: typeof fetch;
}

class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Counts by the minute. Enough to stop a loop or someone guessing; spending has limits of its own. */
function counter(now = Date.now): (who: string, most: number) => void {
  let minute = 0;
  const seen = new Map<string, number>();
  return (who, most) => {
    const at = Math.floor(now() / 60_000);
    if (at !== minute) { minute = at; seen.clear(); }
    const count = (seen.get(who) ?? 0) + 1;
    seen.set(who, count);
    if (count > most) throw new HttpError(429, 'too_many_requests', 'Too many requests. Wait a minute');
  };
}

/** Every route comes from the contract. */
const ROUTES = operationNames.map((name) => ({ name, method: operations[name].http.method, status: operations[name].http.status, parts: operations[name].http.path.split('/').filter(Boolean) }));

/**
 * The engine over REST and MCP. It holds no payments: the provider is in every payment id, and webhooks
 * are passed on. Attempts and spending counters live in `state`: share it before running more than one copy.
 */
export function createGateway(options: GatewayOptions): Server {
  if (options.apiKey.length < 16) throw new PaymentError('configuration_error', 'The gateway API key must have at least 16 characters');
  if (options.webhookForward && options.webhookForward.secret.length < 16) throw new PaymentError('configuration_error', 'The webhook forwarding secret must have at least 16 characters');
  const engine = new Engine(options);
  const mcp = new McpServer(engine);
  const count = counter();
  const server = createServer((request, response) => {
    const { origin } = request.headers;
    if (origin !== undefined && options.allowedOrigins?.includes(origin)) {
      response.setHeader('access-control-allow-origin', origin);
      response.setHeader('vary', 'origin');
      // The browser's question before the request itself. It carries no key and does nothing.
      if (request.method === 'OPTIONS') {
        response.writeHead(204, { 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'authorization, content-type, idempotency-key, mcp-protocol-version, mcp-method, mcp-name', 'access-control-max-age': '600' });
        return void response.end();
      }
    }
    handle(request, options, engine, mcp, count).then(
      ({ status, body }) => send(response, status, body),
      (error: unknown) => {
        if (error instanceof PaymentError) return send(response, errorStatus[error.code], { error: error.toJSON() });
        if (error instanceof HttpError) return send(response, error.status, { error: { code: error.code, message: error.message } });
        // Unexpected errors may quote a request, so the caller only learns that there was one.
        console.error('bridrail gateway: unexpected error', error instanceof Error ? error.name : typeof error);
        return send(response, 500, { error: { code: 'internal_error', message: 'Unexpected error', outcome: 'unknown' } });
      },
    );
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  return server;
}

function send(response: ServerResponse, status: number, body: unknown): void {
  const plain = typeof body === 'string';
  const text = body === undefined ? '' : plain ? body : JSON.stringify(body);
  response.writeHead(status, { 'content-type': plain ? 'text/plain; version=0.0.4; charset=utf-8' : 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...(status === 401 ? { 'www-authenticate': 'Bearer' } : {}), ...(status === 429 ? { 'retry-after': '60' } : {}) });
  response.end(text);
}

async function readBody(request: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'body_too_large', `The body is larger than ${limit} bytes`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function parseObject(body: Buffer): Json {
  if (body.length === 0) return {};
  let parsed: unknown;
  try { parsed = JSON.parse(body.toString('utf8')); } catch { throw new HttpError(400, 'invalid_json', 'The body is not valid JSON'); }
  if (!isObject(parsed)) throw new HttpError(400, 'invalid_json', 'The body must be a JSON object');
  return parsed;
}

async function handle(request: IncomingMessage, options: GatewayOptions, engine: Engine, mcp: McpServer, count: ReturnType<typeof counter>): Promise<{ status: number; body?: unknown }> {
  const { method = 'GET', url = '/', headers } = request;
  const [path = '/', query = ''] = url.split('?');
  let parts: string[];
  try { parts = path.split('/').filter(Boolean).map(decodeURIComponent); } catch { throw new HttpError(400, 'invalid_path', 'The path is not valid'); }
  if (path === '/health') return { status: 200, body: { status: 'ok' } };
  const maxBytes = options.maxBodyBytes ?? 256 * 1024;

  // Webhooks come from providers, which have no API key: their signature is what is checked.
  if (method === 'POST' && parts.length === 3 && parts[0] === 'v1' && parts[1] === 'webhooks') {
    // Anybody can ask here, so the answer never says what is configured.
    if (!options.payments.providers.includes(parts[2]!)) throw new HttpError(404, 'not_found', 'No such route');
    const event = await options.payments.webhooks.verify({ provider: parts[2]!, headers, body: await readBody(request, maxBytes), url }).catch((error: unknown) => {
      if (!(error instanceof PaymentError)) throw error;
      if (error.code !== 'invalid_webhook') console.error(`bridrail gateway: a webhook was not handled: ${error.code}: ${error.message}`);
      throw new HttpError(errorStatus[error.code], error.code, 'The webhook was not accepted');
    });
    await forward(event, options);
    return { status: 200, body: { received: true, id: event.id } };
  }

  // A page on another site must not be able to use a gateway on this machine or network.
  if (headers.origin !== undefined && !options.allowedOrigins?.includes(headers.origin)) throw new HttpError(403, 'origin_not_allowed', 'This origin may not call the gateway');
  const token = /^Bearer (.+)$/i.exec(headers.authorization ?? '')?.[1];
  const grant: Grant | undefined = sameSecret(token, options.apiKey) ? OPERATOR : engine.authenticate(token ?? '');
  const perMinute = options.requestsPerMinute ?? 600;
  if (!grant) {
    count(`address ${request.socket.remoteAddress}`, Math.ceil(perMinute / 10));
    throw new HttpError(401, 'unauthorized', 'Send your gateway key as a bearer token');
  }
  if (grant !== OPERATOR) count(grant.id, perMinute);

  if (path === '/metrics' && options.metrics && method === 'GET') {
    if (grant !== OPERATOR) throw new HttpError(403, 'permission_denied', 'Only the operator may read metrics');
    return { status: 200, body: options.metrics() };
  }

  if (path === '/mcp') {
    if (method !== 'POST') return { status: 405, body: { error: { code: 'method_not_allowed', message: 'Send MCP messages with POST' } } };
    let message: unknown;
    try { message = JSON.parse((await readBody(request, maxBytes)).toString('utf8')); } catch (error) {
      if (error instanceof HttpError) throw error;
      return { status: 400, body: { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'The body is not valid JSON' } } };
    }
    const problem = httpProblem(message, headers);
    if (problem) return { status: 400, body: problem };
    const answer = await mcp.receive(message, grant);
    return answer ? { status: answer.status, body: answer.message } : { status: 202 };
  }

  const route = ROUTES.find((candidate) => candidate.method === method && candidate.parts.length === parts.length && candidate.parts.every((part, index) => part.startsWith('{') || part === parts[index]));
  if (!route) throw new HttpError(404, 'not_found', 'No such route');
  const key = headers['idempotency-key'];
  const input = {
    ...(method === 'POST' ? parseObject(await readBody(request, maxBytes)) : fromQuery(route.name, query)),
    ...(typeof key === 'string' && key !== '' && operations[route.name].input.properties?.['idempotencyKey'] ? { idempotencyKey: key } : {}),
    ...Object.fromEntries(route.parts.flatMap((part, index) => (part.startsWith('{') ? [[part.slice(1, -1), parts[index]!]] : []))),
  };
  return { status: route.status, body: await engine.call(route.name, input, grant) };
}

/** A query string only has text, so the contract says which values are numbers or true and false. */
function fromQuery(name: OperationName, query: string): Json {
  return Object.fromEntries([...new URLSearchParams(query)].map(([field, value]) => [field, fromText(value, operations[name].input.properties?.[field]?.type)]));
}

/** Passes the event on, signed. Any failure is reported to the provider, so that it delivers again. */
async function forward(event: object, { webhookForward, fetch: send = fetch }: GatewayOptions): Promise<void> {
  if (!webhookForward) throw new HttpError(503, 'webhook_forwarding_not_configured', 'Set a webhook forwarding URL, or handle webhooks with the library');
  const body = JSON.stringify(event);
  const timestamp = Math.floor(Date.now() / 1000);
  let ok = false;
  try {
    const answer = await send(webhookForward.url, {
      method: 'POST', body, redirect: 'manual', signal: AbortSignal.timeout(10_000),
      headers: { 'content-type': 'application/json', 'x-bridrail-signature': `t=${timestamp},v1=${hmacHex('sha256', webhookForward.secret, `${timestamp}.${body}`)}` },
    });
    ok = answer.ok;
    await answer.body?.cancel();
  } catch {
    // Reported below.
  }
  if (!ok) throw new HttpError(502, 'webhook_forwarding_failed', 'Your application did not accept the webhook');
}
