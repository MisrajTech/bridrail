# HTTP gateway

REST and MCP over HTTP, for applications in other languages and for agents. It keeps provider credentials to itself.

```sh
export PAYMENT_PROVIDER=moyasar MOYASAR_SECRET_KEY=sk_test_… MOYASAR_WEBHOOK_SECRET=…
export GATEWAY_API_KEY=$(openssl rand -hex 24)
npx --no-install bridrail-fintech serve --port 8080
```

```sh
curl http://127.0.0.1:8080/v1/payments \
  -H "Authorization: Bearer $GATEWAY_API_KEY" \
  -d '{"amount": 15000, "currency": "SAR", "reference": "order_123"}'
```

Every route is in [`openapi.json`](../openapi.json) and [`operations.md`](operations.md). MCP is at `/mcp`. For routing
rules, put them in `bridrail.config.json` ([example](../examples/bridrail.config.json)) and keep credentials
in the environment.

`GATEWAY_API_KEY` is the operator's key and may do everything. Give every other caller a grant with limits:
`--policy policy.json`, described in [agents.md](agents.md#the-policy).

## Repeats

A request with the same `reference` and the same content within 24 hours returns the first payment, with
`"replayed": true`. The same `reference` with other content is refused with `idempotency_conflict`. For a second attempt,
for example after the customer changed the basket, send a new `Idempotency-Key` header. Requests that change nothing ignore it. For callers of the policy, a key belongs to
whoever sent it; a `reference` is the same for everybody, so that one invoice is paid once.

## Webhooks

Point each provider at `https://your-gateway/v1/webhooks/<provider>`. A genuine event is sent on, in the shared form,
to your application. For a provider that is not configured the answer is 404, and no answer on this path says what is:

```sh
export WEBHOOK_FORWARD_URL=https://app.example/payments WEBHOOK_FORWARD_SECRET=$(openssl rand -hex 24)
```

Check `x-bridrail-signature: t=<seconds>,v1=<hex>`: the HMAC-SHA256 of `<t>.<body>` with your secret. If your
application does not answer 2xx, the provider is told to deliver again, so handle each event `id` once.

## Running it

- It listens on `127.0.0.1` unless you pass `--host`. Put TLS in front of it.
- The operator's key can create and refund payments. Keep the gateway on a private network, with only the webhook path
  public.
- Requests from web pages are refused unless their origin is in `allowedOrigins`. Those get the answers that browsers ask for (CORS),
  including the question before a request. A key in a page can be read by whoever opens it: that is for an internal page with a
  grant of its own, and never for `GATEWAY_API_KEY` or a shop's customers.
- Attempts, spending counters and the audit log are files in `--state` (default `~/.bridrail`). They hold payments
  as returned, including saved-card tokens, and are readable by their owner only. Several processes on one machine may
  share the directory; keep it on a local disk.
- On two cores with a local disk, one process took about 400 payments a second with everything written to disk before the
  answer, and two processes sharing the directory about 350 (offline provider, 2026-12-23).
- Each caller of the policy may send 600 requests a minute (`requestsPerMinute`), and an address without a valid key 60.
  Then the answer is 429. The operator's key is not counted. The count is for each process.
- After a refund that ended in `ambiguous_outcome`, look in the provider's dashboard and write down what you found:
  `npx --no-install bridrail-fintech resolve-refund <payment id> --happened no`, with the same `--state`. Until then
  [the money counts as returned](safety.md#one-payment-one-total-of-refunds).
- One process needs nothing else. For several machines with common limits, refunds and one audit log, start it from code
  with [PostgreSQL](stores.md#postgresql) as its state:

```js
import { Payments } from 'bridrail-fintech';
import { createGateway } from 'bridrail-fintech/gateway';
import { PostgresState } from 'bridrail-fintech/store';

const state = new PostgresState(pool);                       // your own pg.Pool
const payments = new Payments({ store: state });
createGateway({ payments, apiKey, policy, state, audit: state }).listen(8080);
```
