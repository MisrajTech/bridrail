import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Payments } from './client.ts';
import { errorStatus } from './contract.ts';
import { PaymentError } from './errors.ts';
import type { WebhookEvent, WebhookInput } from './types.ts';

export interface WebhookRouteOptions {
  /** Which provider sends here. Without it, the last part of the path: `/webhooks/tap`. */
  provider?: string;
  /** In bytes. No provider's webhook comes near the default of 1 MB. */
  maxBodyBytes?: number;
}

type Handler = (event: WebhookEvent) => unknown;

/** The body, or undefined as soon as it is longer than `limit` bytes. */
export async function readBody(request: Request, limit: number): Promise<Buffer | undefined> {
  if (Number(request.headers.get('content-length') ?? 0) > limit) return undefined;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of (request.body ?? []) as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > limit) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * A webhook route for everything built on `Request` and `Response`: Next.js, Hono, SvelteKit, Remix, Astro,
 * Bun, Deno. It verifies, runs `handler` once for each event, and answers so that the provider delivers
 * again whenever your handler failed.
 *
 *     export const POST = webhookRoute(payments, async (event) => { … });
 */
export function webhookRoute(payments: Payments, handler: Handler, options: WebhookRouteOptions = {}): (request: Request) => Promise<Response> {
  return async (request) => {
    const limit = options.maxBodyBytes ?? 1_000_000;
    if (request.method !== 'POST') return Response.json({ error: 'method_not_allowed' }, { status: 405, headers: { allow: 'POST' } });
    const raw = await readBody(request, limit);
    if (!raw) return Response.json({ error: 'body_too_large' }, { status: 413 });
    const { status, body } = await receive(payments, handler, options, { body: raw, headers: request.headers, url: request.url });
    return Response.json(body, { status });
  };
}

/**
 * The same for Node's own request and response: Express, NestJS, Fastify (`request.raw`), Koa (`ctx.req`),
 * `node:http`. Mount it before any body parser, or parse this route with `express.raw({ type: '*\/*' })`.
 */
export function webhookHandler(payments: Payments, handler: Handler, options: WebhookRouteOptions = {}): (request: IncomingMessage & { body?: unknown; rawBody?: unknown; originalUrl?: string }, response: ServerResponse) => Promise<void> {
  return async (request, response) => {
    const answer = await (async () => {
      const parsed = request.rawBody ?? request.body;
      if (parsed !== undefined && typeof parsed !== 'string' && !(parsed instanceof Uint8Array) && request.readableEnded) {
        console.error('bridrail: a body parser ran before the webhook handler, so signatures cannot be checked. Mount the handler first, or use a raw parser');
        return { status: 500, body: { error: 'body_already_parsed' } };
      }
      const chunks: Buffer[] = typeof parsed === 'string' || parsed instanceof Uint8Array ? [Buffer.from(parsed as string)] : [];
      let size = 0;
      if (chunks.length === 0) {
        for await (const chunk of request as AsyncIterable<Buffer>) {
          size += chunk.length;
          if (size > (options.maxBodyBytes ?? 1_000_000)) return { status: 413, body: { error: 'body_too_large' } };
          chunks.push(chunk);
        }
      }
      return receive(payments, handler, options, { body: Buffer.concat(chunks), headers: request.headers, url: request.originalUrl ?? request.url ?? '' });
    })();
    response.writeHead(answer.status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(answer.body));
  };
}

async function receive(payments: Payments, handler: Handler, options: WebhookRouteOptions, input: WebhookInput & { url: string }): Promise<{ status: number; body: unknown }> {
  const last = input.url.split('?')[0]!.split('/').filter(Boolean).at(-1);
  const provider = options.provider ?? (last && payments.providers.includes(last) ? last : undefined);
  try {
    const { event, duplicate } = await payments.webhooks.handle({ ...input, ...(provider ? { provider } : {}) }, handler);
    const { answer } = (await payments.describe(event.provider)).capabilities.webhook;
    return { status: 200, body: answer ?? { received: true, duplicate } };
  } catch (error) {
    // The sender only learns that it has to try again. The reason is for your logs.
    if (!(error instanceof PaymentError)) console.error('bridrail: the webhook handler failed', error);
    else if (error.code !== 'invalid_webhook') console.error(`bridrail: the webhook was not handled: ${error.code}: ${error.message}`);
    return { status: error instanceof PaymentError ? errorStatus[error.code] : 500, body: { error: error instanceof PaymentError ? error.code : 'handler_failed' } };
  }
}
