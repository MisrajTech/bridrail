# Frameworks and languages

## TypeScript and JavaScript

The SDK runs inside your application. Two helpers in `bridrail-fintech/web` cover the one part that differs between
frameworks, the webhook route: they read the raw body, verify it, run your function once for each event, and answer so
that the provider delivers again if your function failed.

| Framework | Use | Example |
| --- | --- | --- |
| Next.js, SvelteKit, Remix, Astro | `webhookRoute` | [`examples/nextjs`](../examples/nextjs) |
| Hono, on Node.js, Bun or Deno | `webhookRoute` | [`examples/hono.mjs`](../examples/hono.mjs) |
| Fastify | `webhookHandler` | [`examples/fastify.mjs`](../examples/fastify.mjs) |
| NestJS | `webhookHandler` | [`examples/nestjs.ts`](../examples/nestjs.ts) |
| Express | `webhookHandler`, or `payments.webhooks.handle` | [`examples/express.mjs`](../examples/express.mjs) |
| Koa | `webhookHandler(…)(ctx.req, ctx.res)` | |
| `node:http` | `payments.webhooks.handle` | [`examples/node-server.mjs`](../examples/node-server.mjs) |

```ts
// app/api/webhooks/[provider]/route.ts
import { webhookRoute } from 'bridrail-fintech/web';

export const POST = webhookRoute(payments, async (event) => {
  if (event.type === 'payment.succeeded') await fulfilIfPaid(event.payment);
});
```

The provider is the last part of the address, such as `/api/webhooks/tap`, or the `provider` option.

**Edge runtimes.** The library uses `node:crypto` and `Buffer`. It runs where those exist: Node.js, Bun, Deno, and
Cloudflare Workers with `nodejs_compat`. Only Node.js is tested. `bridrail-fintech/store` has a file store and so also needs
`node:fs` to be there.

**In a browser,** `bridrail-fintech/browser` has `isPaid`, `toDecimal`, `fromDecimal`, the decimals of each currency, `PaymentError` and
the types. Keys and `Payments` stay on the server.

## Everything else

Python, Go, Rust, PHP, Java and Ruby have [typed clients](../clients/README.md) for the [gateway](gateway.md). Others can
generate one from [`openapi.json`](../openapi.json).

| You use | Webhook check |
| --- | --- |
| FastAPI | `Depends(webhook())` from `bridrail.fastapi` |
| Django, Flask, Starlette | `verify_webhook(body, signature, secret)` |
| `net/http`, chi, gorilla/mux | `bridrail.WebhookHandler(secret, handle)` |
| Gin, Echo, Fiber | `bridrail.VerifyWebhook(body, signature, secret, time.Now())` |
| axum, actix-web, Rocket | `bridrail::verify_webhook(&body, signature, secret)` |
| Laravel | the `VerifyWebhook` middleware |
| Symfony, WordPress, plain PHP | `Bridrail\Webhook::verify($body, $signature, $secret)` |
| Spring, Quarkus, Micronaut | `Webhook.verify(body, signature, secret)` |
| Rails, Sinatra | `Bridrail.verify_webhook(body, signature, secret)` |

## Tested with

| | How |
| --- | --- |
| Python, Go, Rust, PHP, Java, Ruby clients | The same scenario against a real gateway, in CI: `npm run test:clients` |
| FastAPI, Go's `net/http` | Their own test clients, in the same run |
| Hono 5, Fastify 5, NestJS 12 | The example files, run by hand with the real packages on 2026-12-23: pay, forged webhook, genuine webhook |
| axum | The example is compiled, not run |
| Next.js | Type-checked, not run |
| Laravel, Spring, Rails | **Not run.** Their package indexes could not be reached where this was built. The verification they call is tested |
