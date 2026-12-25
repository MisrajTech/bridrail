# Architecture and decisions

What LiteLLM is to language models, this is to payments: one call, your own provider accounts and keys, and no company in
between. It is a library. It is not a processor, a gateway company, a ledger or a place where money or card numbers rest.

| | Loaded or running |
| --- | --- |
| `import 'bridrail-fintech'` | Fourteen small files and one connector. No file system, no database, no timers, no engine |
| The checkout | Optional, a package of its own. Its state is the shop's order |
| Engine, limits, approvals, audit file | Optional, only when agents or the gateway are used (`bridrail-fintech/agent`) |
| Gateway | Optional: one process for other languages, with no database |
| `bridrail-fintech/store` | Optional: idempotency keys and refunds in files, or in your own PostgreSQL or Redis. No driver comes with it |
| `bridrail-fintech/browser` | `isPaid`, amounts and types, for a page |

`test/scope.test.ts` holds the code to this table.

```
  MCP (mcp.ts)   REST (gateway/)   command line (cli.ts)        your application
         └──────────────┼──────────────┘                         payment(), Payments
                        │                                                │
   contract.ts ── Engine (engine.ts)                                     │
                  permission, limits, approval, attempts, audit          │
                        └───────────────────────┬────────────────────────┘
                                                ▼
Payments (client.ts)      validation, ids, idempotency, retries, failover
  ├─ router.ts            which providers, in which order. Pure
  ├─ health.ts            circuit breaker and latency
  ├─ idempotency.ts       store interface and the in-memory store
  ├─ refunds.ts           what was given back of each payment, in that store
  ├─ http.ts              one request, and what its failure means
  └─ registry.ts          generated; loads a connector on first use
       └─ connectors/*    everything about one provider, in one file
```

The core imports nothing above it: an application that only takes payments never loads the engine. The engine has no
way to a provider except the same `Payments` client.

## The checkout, and how an order is settled

```
 template / island / page      headless.ts          server.ts                      your shop
 (only draw)            ───▶   (state, no    ───▶   (asks, takes, releases) ───▶   order() / save()
                                browser)                 │        │
                                              rules.ts ◀─┘        └▶ Payments ─▶ provider
                                           (rules, no I/O)
```

Everything that can change an order goes through one path, whoever asks: a page, a returning customer, a webhook or the
shop's own sweep. It asks the provider about every open try, takes the one reservation that counts, releases the others,
and joins the result with what the shop has by then. What a browser or a webhook says is a reason to ask, never an answer.

```mermaid
stateDiagram-v2
  [*] --> open
  open --> processing: the provider is not sure, or does not answer
  open --> failed: declined or expired
  failed --> open: another try
  processing --> paid
  open --> paid: taken, in the order's amount and currency
  open --> unresolved: an answer was lost, or another amount was paid
  processing --> failed
  unresolved --> paid: the payment was found
  paid --> refunded
```

`paid` and `refunded` never go back. Nobody can pay an order that is `processing` or `unresolved`. The strongest fact wins:
paid, unresolved, refunded, processing, open, failed (`judge` in `rules.ts`).

| Between | What keeps two of them apart |
| --- | --- |
| Two presses, two tabs, two servers | The order itself. A try is written on it before any provider is asked, and only one of them can write it. The page that is still open is used again |
| Two requests in one server | Writes to an order run one after another |
| Two servers that write | `save` returns `false` when the order changed since `was`, and it is read and decided again |
| A process that dies | After two minutes its try counts as *unknown*, not as free. If the providers it may have asked can be searched and all say that there is no payment, the customer can go on. Otherwise a person decides |

## Decisions

**Unknown is a state, not an error.** A lost answer, a dead process and a provider that is away all end in a state the
customer can read and the shop can act on. None of them leads to a second payment by itself.

**A second page is worse than an old one.** While a payment page is open, pressing *pay* leads back to it for ten minutes,
unless the customer has returned from it. It means one page that can take money, and one request less.

**The shop's order is the only state.** The library is a layer over the merchant's own provider accounts: it holds no
money, no card data, no customers and no books. The checkout keeps its few lines (`attempts`, `status`) with the shop's
order, through the shop's own `order` and `save`. That record is also the lock between servers, so there is no database,
queue, worker or service of ours to run.

**A store is needed for real money, and is never ours.** Keys and refunds have to outlast a process. Stores for files, PostgreSQL and
Redis come with the package in an entry of their own, over a client that you already have. They were examples to copy, and what
has to be copied is left out. Nothing loads them, and nothing here depends on a database.

**Refunds are counted here, not only there.** Seven providers call a refunded payment paid, and some take a second refund. One
small book for each payment, written before the refund is sent, answers both. It holds amounts and nothing else. A lost answer
counts as returned until a person has looked, which can hold up a refund that was fine: that is the cheaper mistake.

**One table of operations.** Names, schemas, stages, routes and descriptions are in `contract.ts`. MCP tools, routes,
commands, OpenAPI, JSON schemas, the reference, `llms.txt` and the agent skill are made from it, and CI fails when one is
out of date. The SDK's types are written by hand, because they read better; a test and the compiler hold them to the
contract.

**Agents get less, not something else.** The engine applies the grant and then calls what the SDK calls. A surface
cannot have a rule of its own, so it cannot forget one.

**A simulation runs the real connector.** Its transport notes the request and stops. There is no second description of
what a provider would be sent that could be wrong.

**Approval is a signature, not a flag.** The gateway holds only public keys. A stolen gateway, or an agent that finds
another tool, cannot approve.

**MCP without its SDK.** The current revision is stateless: one request, one answer. That is about 130 lines here; installing
the official client and SDK brought 98 packages. Both official clients are used to check it, outside the repository.

**Other languages get clients, not copies.** A second implementation of signatures, retries and money in Python or Go would
be a second place for each mistake. Their typed clients are generated from the contract and hold no rule about payments.

**No connector compiler.** See [below](#why-there-is-no-connector-compiler).

**The provider is part of every id.** `tap:chg_…` can be retrieved or refunded with no database and after switching
providers. LiteLLM does the same with `provider/model`.

**An error says whether anything may have happened.** `outcome` is decided in `http.ts`, from how the request failed, and
not by each connector. Retries and failover depend on it alone.

**Connectors get a transport, not a client.** They cannot set their own retry policy, and tests can give them any
answer.

**Look before changing.** Capture, void and refund first retrieve the payment. It costs one request, and catches wrong
amounts, wrong currencies and payments in the wrong state before money moves.

**Connectors do not share a base class.** Common code is in small functions. Active Merchant's gateways and
Hyperswitch's connector traits show both ends; for seventeen connectors, functions were shorter.

**Our own currency table.** `Intl` follows display habits: it reports 0 decimals for IQD, where ISO 4217 has 3. The checkout reads
the same table, through `bridrail-fintech/browser`.

**TypeScript and Node's own test runner.** Tests run on the source with no build step. The only development dependencies
are `typescript` and `@types/node`.

## What was read, and what was taken

| Source | Taken | Left, and why |
| --- | --- | --- |
| @rawasi/payments | Five connectors' status maps and signatures, adapted | Saudi-only helpers; its currency digits come from `Intl` |
| PayKernel | MyFatoorah, Tap follow-ups, Paymob inquiry, adapted | Its packages: the MyFatoorah gateway alone is about 3,000 lines |
| Active Merchant | OPPWA payment types and success codes | Card-present code: it takes raw card numbers |
| Juspay connector-service, Hyperswitch | noon's statuses, operations and signature; Checkout.com events and idempotency; the OPPWA webhook | Rust traits and generated types; noon's card request, which takes raw card numbers |
| iyzipay, checkout-sdk-node, thawani-node, rs-thawani, moyasar-php, Paymob's skill | Endpoints, signing, field order | The packages themselves, and their HTTP clients |
| LiteLLM | Ideas: one function, provider prefix, lazy registry, missing-variable check, mock answers, cost map, keys with budgets that stay in the gateway, tools per key | Code. Its fallbacks may repeat a call, which is fine for a model and not for a charge. Its cost map: payment fees are in each merchant's contract, so they are configured, not shipped |
| Model Context Protocol | Revision 2026-07-28 and the handshake before it, from the specification | The SDK |
| Apache Camel | Idea: claim, confirm, remove | Code |

No package was reused as a dependency. Each brings its own client, error types and money handling, and official SDKs
cover one provider each. What was worth reusing was knowledge, and it is recorded in
[`registry/provenance.json`](../registry/provenance.json).

## Why there is no connector compiler

A generator is worth it when connectors repeat themselves. These were counted, not guessed at: 17 connectors average
about 120 lines, and most of each is what cannot be generated from an API description: which status means the money is
taken, what a signature covers, what a lost answer means. No provider here publishes a machine-readable file that says
so.

Adding noon tested it. It took one connector of 111 lines and one fixture, no change to the client, router or another
connector, and passed the 24 shared checks and 7 of its own. The scaffold (`new-connector`) already writes the part that
repeats. A compiler would add a language to learn and a second place for bugs, to save about 30 lines per provider.
What would change this: several providers on one platform, or official OpenAPI files that cover webhooks.

## Room for wallets, payouts and BNPL

Buy-now-pay-later turned out to be payments already: Tabby and Tamara are two connectors, two payment methods and optional
`items` in the request. Wallets with a hosted page are the same. Neither needed an operation of its own. Payouts move money the other way and need operations of their own: new entries in the contract, with their
own grants and limits, since nothing about creating payments implies permission to pay out.

## Not included, on purpose

Subscriptions, accounting ledgers, a scheduler, dashboards, analytics, payouts and card vaults. Anything like that belongs
in another project that uses this one. This repository contains no proprietary code and no hooks for any.
