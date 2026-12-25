# Bridrail

[العربية](README.ar.md) · [rails.brdgpay.com](https://rails.brdgpay.com) · on npm as `bridrail-fintech`

**One installation. One contract. Any supported provider. Any AI agent.**

Payments for the GCC and Middle East, for applications and for agents, on one small engine.

```js
import { payment } from 'bridrail-fintech';

const result = await payment({ provider: 'moyasar', amount: 15000, currency: 'SAR', reference: 'order_123' });
// Send the customer to result.nextAction.url
```

Leave out `provider` and your configuration chooses. Credentials come from the environment, so changing provider is a
change of configuration. No database, no Redis, no account with us, no runtime dependencies.

**What LiteLLM is to language models, this is to payments.** You bring your own provider accounts and keys; the library is one
call in front of them. It is not a processor and not a company in between: the money goes from the customer to your provider
to you, and the provider's word on a payment is the only one that counts. [How that is kept so](docs/architecture.md)

> **Status: 0.2.1, before the first real transaction.** Seventeen connectors are implemented and tested against prepared answers in the
> shape of each provider's documentation. **None has been run against a provider's sandbox or in production
> yet.** Run `npm run sandbox` with your own test keys before you rely on one. [What is verified](docs/verification.md)

## One core, five ways in

| | |
| --- | --- |
| **SDK** | `payment({ … })`, or `new Payments({ … })` for full control |
| **MCP** | `npx --no-install bridrail-fintech mcp`, or `/mcp` on the gateway |
| **REST** | `npx --no-install bridrail-fintech serve`, with an [OpenAPI document](openapi.json) |
| **Command line** | `npx --no-install bridrail-fintech create-payment --amount 15000 …` |
| **Skill** | [`skills/accept-payments`](skills/accept-payments/SKILL.md), and [`llms.txt`](llms.txt) |
| **Checkout** | [`bridrail-fintech-checkout`](packages/checkout/README.md), a separate and optional package |

[Fourteen operations](docs/operations.md) are defined once, in [`src/contract.ts`](src/contract.ts). The tools, routes,
commands, schemas and reference are made from it. MCP, REST and the command line run them through one engine, which
calls the same client as the SDK.

## A checkout, if you want one

![The same checkout in Arabic and English. With Tabby chosen, the amount is torn into its four payments](docs/images/checkout.png)

`<fr-checkout order="4471">` shows whatever ways to pay your configured providers offer, in Arabic and English, in React,
Next.js, Vue, Angular, Svelte or plain HTML. You add it once. Switching, adding or removing a provider is a line in the
environment: [seven configurations were bought from in a real browser](docs/verification/store-2026-12-23.md), with the
same compiled shop, against practice providers.

Or take one of eight templates that also ask for the address and the delivery, in the page, in a sheet or at the side.
All of them use the same engine, and none of them knows a provider.

![The eight checkout templates, in English and Arabic, light and dark](docs/images/templates.png)

[The checkout](packages/checkout/README.md) · [a whole Next.js shop](examples/store) · `npm run studio`, to shape it with a live preview

## Your stack

| | |
| --- | --- |
| **TypeScript, JavaScript** | This package. Webhook routes for Next.js, Hono, SvelteKit, Fastify, NestJS and Express in `bridrail-fintech/web` |
| **Python, Go, Rust, PHP, Java, Ruby** | [Typed clients](clients/README.md) for the gateway, with FastAPI and Laravel support |
| **Anything else** | Generate a client from [`openapi.json`](openapi.json) |

In a browser, `bridrail-fintech/browser` has `isPaid`, `toDecimal` and the types, and nothing that needs Node.js or a key.
[Frameworks and languages](docs/frameworks.md)

## For agents

An agent can find a provider, see what it needs and simulate a payment without reading any provider's documentation:

```json
{ "mcpServers": { "payments": { "command": "npx", "args": ["--no-install", "bridrail-fintech", "mcp"], "env": { "PAYMENT_PROVIDER": "mock" } } } }
```

That server can discover and simulate, and nothing else. To let an agent execute, give it a key of its own on the gateway,
with named operations, limits per currency, an amount above which a person signs, and an audit log. It never sees a
provider credential. [Payments for AI agents](docs/agents.md)

## Providers

| | Checkout | Reserve, capture | Refund | Countries |
| --- | --- | --- | --- | --- |
| **Moyasar** | redirect | capture only | partial | SA |
| **Tap Payments** | redirect | ✓ | partial | SA AE KW BH QA OM JO EG |
| **HyperPay** | widget | ✓ | partial | SA AE JO EG BH KW QA OM |
| **PayTabs** | redirect | ✓ | partial | SA AE EG OM JO KW IQ MA QA |
| **MyFatoorah** | redirect | – | partial | KW BH JO OM AE SA QA EG |
| **Paymob** | redirect | capture only | partial | EG SA AE |
| **Checkout.com** | redirect | ✓ | partial | AE SA KW BH QA OM JO EG |
| **Amazon Payment Services** | form | – | partial | AE SA EG JO KW QA OM BH |
| **iyzico** | redirect | ✓ | partial | TR |
| **noon payments** | redirect | ✓ | partial | AE SA EG |
| **Thawani** | redirect | – | full only | OM |
| **Tabby** | redirect | always | partial | SA AE KW |
| **Tamara** | redirect | always | partial | SA AE KW BH OM |
| **Geidea** | redirect | – | partial | SA EG AE |
| **ClickPay** | redirect | ✓ | partial | SA |
| **Paylink** | redirect | – | dashboard only | SA |
| **Al Rajhi Bank (neoleap)** | redirect | – | full only | SA |

"Always": buy now, pay later only reserves the money, so [capture it](docs/providers.md#known-limits) when the status is `authorized`.

[Full matrix, methods and known limits](docs/providers.md). Eleven more providers are researched but not
implemented, and are listed there as such. For Saudi Arabia, [who is on the central bank's registers and what each
connector covers](docs/saudi-arabia.md).

## Five minutes to a payment

Needs Node.js 20.19 or later.

**1. Install and try it offline.** The mock provider needs no account.

```sh
npm install bridrail-fintech            # or the file that `npm ci && npm pack` makes in this repository
PAYMENT_PROVIDER=mock npx --no-install bridrail-fintech pay
```

`--no-install` makes sure that `npx` only ever runs what
you installed, and never fetches something of that name next to your keys. Installed, the command is also called `bridrail`.

**2. Practise with payment pages, declines and webhooks,** still without an account:

```sh
npx --no-install bridrail-fintech sandbox --shop http://localhost:3000
```

This starts practice providers on your computer, with a dashboard that shows every request and can make things go wrong. They
follow the providers' documentation; they are not the providers.

**3. Use a real sandbox.** Moyasar gives out test keys on sign-up:

```sh
export PAYMENT_PROVIDER=moyasar
export PAYMENT_API_KEY=sk_test_…
npx --no-install bridrail-fintech doctor     # checks the configuration, contacts nobody
npx --no-install bridrail-fintech simulate --amount 15000 --currency SAR --reference order_123
                                             # shows the request that would make the payment, contacts nobody
npx --no-install bridrail-fintech pay        # creates a payment and prints its payment page
```

**4. Take a payment in your code.**

```js
const order = { amount: 15000, currency: 'SAR', reference: 'order_123' };

const created = await payment({ ...order, returnUrl: 'https://shop.example/return', idempotencyKey: order.reference });
await db.orders.update(order.reference, { paymentId: created.id });
redirect(created.nextAction.url);
```

**5. Find out whether it was paid.** The customer coming back proves nothing, so ask:

```js
import { isPaid } from 'bridrail-fintech';

const result = await payment.retrieve(order.paymentId);
if (isPaid(result, order)) fulfil(order);     // status, amount and currency all have to match
```

A payment that was refunded is not paid any more. Seven providers go on calling it paid, so Bridrail adds the refunds it made or
heard of by webhook. It keeps them in the [`store`](docs/stores.md): give it one that lasts before you take real money.

**6. Handle the webhook,** with the body exactly as it arrived:

```js
await payment.client().webhooks.handle({ body: rawBody, headers, url }, async (event) => {
  if (event.type === 'payment.succeeded') await fulfilIfPaid(event.payment);
});
```

A complete shop in one file: [`examples/node-server.mjs`](examples/node-server.mjs). Also
[Express](examples/express.mjs) and [Next.js](examples/nextjs).

## Changing provider

Change `PAYMENT_PROVIDER` and the credentials. `npx --no-install bridrail-fintech providers tap` lists what each one needs.

```sh
PAYMENT_PROVIDER=tap  TAP_SECRET_KEY=sk_test_…
```

See it with four providers: `node examples/demos/1-switch-provider.mjs`. Set the credentials of several and
`PAYMENT_PROVIDER=moyasar,tap` gives the order of preference. Two things decide whether that is really all:

- **Send what the strictest provider needs.** Some insist on a customer name, email, phone or billing address. If you
  always send `customer`, `billing`, `returnUrl` and `webhookUrl`, six providers that take SAR run the same code;
  [a test proves it](test/switching.test.ts). iyzico also needs an identity number, through typed `providerOptions`.
- **Handle all three kinds of `nextAction`:** `redirect`, `form` and `widget`. The example server does.

Payments made before the switch keep working while the old provider stays configured, because `payment.id` names its
provider (`tap:chg_…`). Saved cards do not move: a token only works with the provider that issued it.

## What the methods do

`payment` has `retrieve`, `capture`, `void`, `refund` and `simulate`. A `Payments` client, which `payment.client()`
returns and `payment.configure(options)` replaces, has all of these:

| | |
| --- | --- |
| `create(request)` | Start a payment. `capture: false` only reserves the money |
| `simulate(request)` | What `create` would do, down to the request it would send. Contacts nobody |
| `retrieve(id)` | The provider's answer now |
| `capture(id)`, `void(id)` | Take or release reserved money |
| `refund({ paymentId, amount? })` | Return money, never more in total than was paid |
| `resolveRefund({ paymentId, happened })` | After a refund whose answer was lost: write down what you found out |
| `webhooks.handle(input, fn)` | Verify, then run `fn` once per event |
| `chargeSavedCard({ token, … })` | Charge a kept card without the customer |
| `route(request)` | Which providers would be tried, and why |
| `describe(provider)` | What it can do and what it needs |

Amounts are whole minor units in the currency's own precision: `15000` is SAR 150.00 and KWD 15.000.

## When something goes wrong

Every error is a `PaymentError` with a stable `code`. One property matters more than the rest:

```js
catch (error) {
  if (error.outcome === 'unknown') {
    // The provider may have acted. Do not charge again: look first.
  } else if (error.retryable) {
    // It certainly did not. Trying again is safe.
  }
}
```

A lost answer is never retried or sent to another provider, unless the provider itself ignores repeats.
[How duplicates are prevented](docs/safety.md)

Keys and refunds are kept in memory unless you say otherwise, and Bridrail warns about that in production:

```js
import { FileStore } from 'bridrail-fintech/store';      // or PostgresState, or redisStore

const payments = new Payments({ store: new FileStore('.bridrail') });
```

[Stores](docs/stores.md)

## Several providers

```js
import { Payments } from 'bridrail-fintech';

const payments = new Payments({
  providers: { moyasar: {}, tap: {}, myfatoorah: {} },
  routing: {
    rules: [
      { when: { currency: 'KWD' }, providers: ['myfatoorah', 'tap'] },
      { when: { paymentMethod: 'mada' }, providers: ['moyasar', 'tap'], strategy: 'cost' },
    ],
    fees: { moyasar: { percent: 1.0 }, tap: { percent: 1.5 } },
  },
});
```

Priority, weights, cost, latency, circuit breakers and failover, all without randomness.
[Routing](docs/routing.md)

## Add a provider

```sh
npx --no-install bridrail-fintech new-connector my-bank
```

This writes one connector and its conformance test, which pass before you change anything. No core file changes.
[Connector guide](docs/connectors.md)

## Cost

No runtime dependencies. About 30 KB gzipped for the SDK and one connector, and microseconds per payment. The engine and MCP
server are only loaded by those who use them.
[Measurements and budgets](docs/benchmarks.md)

## Alternatives

[How it compares](docs/comparison.md) with MoneyHash, Wathba, Hyperswitch and others, and when to choose them.
Look at these too, especially if you want something further along:

- [PayKernel](https://github.com/paykernel/paykernel) (MIT): TypeScript, fewer regional providers, but durable stores,
  reconciliation, and sandbox runs recorded for Paymob and Moyasar.
- [@rawasi/payments](https://github.com/rawasijs/rawasi) (MIT): Saudi providers, including Tabby and Tamara. HyperPay is
  reported in use by a store.
- [Hyperswitch](https://github.com/juspay/hyperswitch) (Apache-2.0): a full payment platform to run yourself.

Several connectors here were adapted from the first two, and noon's from Hyperswitch's authors. [Notices](THIRD_PARTY_NOTICES.md)

## More

[Agents](docs/agents.md) · [Operations](docs/operations.md) · [Architecture and decisions](docs/architecture.md) · [Webhooks](docs/webhooks.md) · [Stores](docs/stores.md) · [Security](SECURITY.md) · [Standards and local rules](docs/compliance.md) ·
[Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

Apache-2.0. Not affiliated with any provider named here. Being able to call a provider does not make you
compliant: your contract, licences and PCI DSS scope stay yours.
