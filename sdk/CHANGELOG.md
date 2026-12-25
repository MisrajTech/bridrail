# Changelog

This project follows [Semantic Versioning](https://semver.org). Error codes, statuses, event types and ids are part of the
public interface. Before 1.0, a minor version may break it, and will say so here.

## 0.2.1 (2026-12-25)

No behaviour of the SDK, the checkout or a client changed. All three npm packages carry the same version, so all three get it.

- **`bridrail-fintech-mcp`:** its answers, its pages and the README of a made project install the packages from npm by name.
  They still described the time before the first release.
- **The documentation server at `rails.brdgpay.com/mcp`:** `generate_integration` answers with `npm install` and the names. It asked for `.tgz` files.
- **`bridrail-fintech-mcp`:** a FastAPI or Django project that it makes gets the Python client from PyPI, as `bridrail-fintech>=0.2.0,<0.3`,
  and no copy of it in `third_party/`. The clients for Go, Java, PHP and Ruby are still files in the project.
- **`bridrail-fintech-mcp`:** in a project with plain HTML pages and a server in another language, `npm install` in `gateway/` finds the packages.
  Its `package.json` looked for `third_party/` in the wrong folder.
- **`bridrail-fintech`:** the README describes the installation from npm only.
- **Python:** version 0.2.0 on PyPI is the same client, and works with this gateway.

## 0.2.0 (2026-12-24)

The first version under the name **Bridrail**, and the first one meant for npm. It fixes every problem that was found when the
0.1.0 candidate was taken apart, most of them about not paying, refunding or fulfilling twice. No connector has met a real provider yet: that has not changed.

### If you used the candidate (`fintech-router`)

| | Before | Now |
| --- | --- | --- |
| Packages | `fintech-router`, `fintech-router-checkout` | `bridrail-fintech`, `bridrail-fintech-checkout` |
| Command | `fintech-router` | `bridrail`, or `bridrail-fintech` |
| Configuration file | `fintech-router.config.json` | `bridrail.config.json` |
| State directory | `~/.fintech-router`, `FINTECH_ROUTER_STATE` | `~/.bridrail`, `BRIDRAIL_STATE`. Move the old directory there, or name it with `--state`: it holds keys, limits and the audit log |
| Tables in PostgreSQL | `fintech_router_state`, `fintech_router_audit` | `bridrail_state`, `bridrail_audit` |
| Header of forwarded webhooks | `x-fintech-router-signature` | `x-bridrail-signature` |
| Metrics | `fintech_router_…` | `bridrail_…` |
| Clients | `FINTECH_ROUTER_URL`, `FINTECH_ROUTER_KEY`; packages called `fintech-router` | `BRIDRAIL_URL`, `BRIDRAIL_KEY`; packages called `bridrail`; in Laravel `services.bridrail` |

`PAYMENT_PROVIDER`, the credentials of the providers, the elements `<fr-…>`, ids of payments and error codes are the same.

### What behaves differently

- **Refunds of one payment count together**, under both of its ids, whoever makes them: application, operator or agent. What would be
  over the amount that was paid is refused with `invalid_request` before anything is sent.
- **A refund without a clear answer counts as made**, also for a new key, until a person says what became of it:
  `payments.resolveRefund({ paymentId, happened })`, or `bridrail resolve-refund`.
- **A refunded payment is not paid any more**, also at the seven providers that go on saying so. `retrieve`, `findByReference` and webhooks give
  `partially_refunded` or `refunded` with `amountRefunded`, and an order in the checkout becomes `refunded`. After a lost refund the status there is
  `unknown`. Such an event is `payment.refunded` and not `payment.succeeded`.
- **Voiding a payment that was already taken** counts as a full refund, and is refused once part of it went back.
- **`--yes=false`, `--yes no` and every other value but `true`** execute nothing. So does a word that belongs to no flag.
- **Card numbers in any text** are refused, not only in fields that are named like one.
- **After a timeout, Tap gets the same request once more** with the same key, and so do Checkout.com's capture, void and refund, and Moyasar's
  saved cards. A customer can wait for two timeouts instead of one. No other provider is ever sent a change again.
- **`get_refund` for a grant with a scope** needs the refund to be shown to belong to the payment. For others, `paymentId` in the answer is the payment that the
  provider names.
- **The id of a refund at Moyasar** has the running total behind it (`moyasar:pay_….2500`), so that two of one payment differ.
- **Webhook ids at MyFatoorah and iyzico** are made from what is signed. A webhook without any id gets one from its content.
- **In production, a client with only its memory** warns once. The memory holds 50,000 keys instead of 10,000, and says so when it has to drop one early.
- **`doctor` and `check_configuration` refuse placeholders** such as `sk_test_...`.
- **The gateway** answers 404 for webhooks of a provider that is not configured, gives no reason on that public path, and ignores
  `Idempotency-Key` where nothing is changed.
- An answer that a provider gave to a change and that cannot be read has the outcome `unknown`, also as `provider_error`. A payment without an id is an error.

### Added

- `bridrail sandbox`: practice providers on your computer, with payment pages, webhooks and a dashboard.
- `bridrail-fintech/store`: `FileStore`, `PostgresState` with `postgresSchema`, and `redisStore`, tested on real ones. No driver comes with them. [Stores](docs/stores.md)
- `bridrail-fintech/browser`: `isPaid`, amounts, currencies, `PaymentError` and types, without anything that needs Node.js.
- `Payments.resolveRefund`, `Payments.adoptState`, `StateStore.read`, `capabilities.reportsRefunds`, `describe().placeholders`, `isKnownCurrency`, `knownCurrencies`;
  for connectors `eventId`, `paymentId` on a refund, and `shown` on a request whose body is encrypted.
- The checkout: `signs` and `marks`, for the currencies' own signs; the Omani rial and the Turkish lira among them.
- `PUBLISHING.md`, and a release workflow that publishes both packages.

### Fixed

Money and safety:

- The checkout showed amounts in Iraqi dinars 1000 times too high, and PKR, LBP, SYP, YER and IRR 100 times. It now reads the table that payments are counted with. (B1)
- An agent could refund one payment twice by using its other id. (B2)
- The command line executed in production for `--yes=false`. (B3)
- `get_refund` showed a restricted agent the refunds of others, also at providers it may not use. (B5)
- `isPaid` stayed true after a full refund at PayTabs, ClickPay, HyperPay, iyzico, MyFatoorah, Thawani and Al Rajhi. (B6)
- The memory forgot finished keys after 10,000 others, without a word. (B9)
- Two webhooks without an id were taken for one, and the second was never handled. (B10)
- Card numbers in a reference, a description or a name were sent on. (B12)
- A refusal of Al Rajhi written as `NOT_CAPTURED` was reported as a pending refund. (B14)
- `simulate_change`, and trying a change, told a restricted agent the state of somebody else's payment. (B16)
- One genuine webhook of MyFatoorah or iyzico could be sent again under invented ids. (R4)
- Two part refunds at Moyasar had the same id. (D3)

Everything else:

- Tap refused customers with phone numbers from most countries, and Checkout.com and MyFatoorah left them out. All country codes that the ITU has assigned are known. (B4)
- The circuit breaker never opened for providers that can be searched, and let every waiting payment through after a pause. (B7, B8)
- Simulating a Paylink payment showed the login. Al Rajhi's encrypted body is shown as it was before. (B11)
- `allowedOrigins` let no website in. (B13)
- Theme colours written as `yellow` or `rgb(…)` got unreadable words. (B15)
- The three-digit codes of mada gave no reason for a refusal. (B17)
- `Idempotency-Key` on a question was refused. (B18)
- `--yes` before a command swallowed the command. (B19)
- The public webhook path listed the configured providers. (B20)
- MCP refused batches, which revision 2025-03-26 asks for. (B21)
- In the checkout, a panel was announced in English on an Arabic page, elements did not say their language, and after a payment by keyboard the focus was lost. (B22)
- Coming back from paying, or pressing *pay*, asked the provider without a limit. (B23)
- A timeout ended without the repeat that the documents promise, and simulations promised too much. (B24, B25)
- `useCheckout` kept its first order when another was passed. (R7)
- The documents said a number of things that were not so: sizes, providers, phases, presets, webhook proofs.

## 0.1.0 (a candidate, never published)

It was called `fintech-router`. The names below are the ones of today.

**Security, for anyone who has the first candidate of 0.1.0:** its Tap and Paymob connectors believed the order reference in a
webhook, which neither provider signs. A customer who had paid one order could get another of the same amount marked as
paid. Both now read the payment from the provider. Replace the first candidate.

Also changed since the first candidate: `POST /v1/routes` is now part of `POST /v1/simulations`, `GET /v1/providers` lists all
providers under `providers`, and a repeated `reference` over REST returns the first payment instead of making a second. The
SDK's methods are unchanged.

Added since the first candidate:

- **Universal Checkout** (`packages/checkout`), optional and separate: one server route, web components, a React wrapper, a
  headless store, six looks, three layouts, Arabic and English, and a studio with a live preview.
- **Eight checkout templates** in one catalog: Fusion Air, Bento Pro, Wallet Stack, Fusion Pills, Control Center, Glass
  Fusion, Fusion One and Adaptive, with a lab to compare them. They ask for the address and the delivery when one is missing.
- **The island**: a liquid pill that is the whole checkout, and a version of it with React and Motion to copy.
- **Placements**: any checkout in the page, floating, in a sheet or at the side, clear of the notch and the keyboard.
- **Addresses and deliveries** in the checkout's engine and route, through two adapters. The shop decides on both.
- **The total the customer saw** is checked before a payment starts.
- **Coming back by the back button**, or by closing the payment window of an app, asks whether the order was paid.
- **The riyal sign**, and the UAE dirham's, as SVG in the checkout and for every other price: `Price`, `<fr-price>` and `signSvg`.
- **An example shop** in Next.js (`examples/store`), and practice providers to run it without an account
  (`startSimulator` in `bridrail-fintech/testing`).
- Connectors for **Geidea, ClickPay, Paylink and Al Rajhi Bank (neoleap)**, and `docs/saudi-arabia.md`: who is on the Saudi
  Central Bank's registers, and what each connector covers.
- `webhookUrl` may contain `{provider}`. Webhooks are answered in the words a provider waits for, where it has any.

- **The card, while it is typed**: marks that follow the digits, mada with its Visa or Mastercard, lengths and security codes
  by network, errors only after leaving a field, and a cursor that goes on by itself, in every template, from what the
  provider's own form reports. Lists with their source and date in `bridrail-fintech-checkout/cards`.
- **The card, typed in the checkout itself** (`card: 'here'`): the fields of Moyasar, Tap, Checkout.com and HyperPay in all eight
  templates, the page and the island, with a card that follows the typing. Core: `cardToken`, `cardForm: 'here'`, `cardFields` in
  `describe`, and `failure.reason` for why a bank refused.
- **Only the payment** (`only: 'payment'`): no address and no delivery.
- **Every end of a payment in words**: seven reasons for a refusal, the bank's page, a payment that is still checked, and one
  nobody knows about yet. A card is no longer followed by "opening the payment page" when there is none.
- **Apple Pay in the checkout** through Moyasar's and Checkout.com's own buttons. Not yet tried on a device.
- **The marks of the networks** as SVG: `import 'bridrail-fintech-checkout/logos'`, and `useLogos` for your own files.
- **Layouts for every width**: two columns from 640 pixels, the summary beside the steps from 720, and a flat card on a phone
  that lies on its side.
- `checkoutComHandlers` is gone: Checkout.com retired Frames in June 2026. Its successor, Flow, is built in.
- **Nothing to run beside your shop.** The checkout is safe on several servers with only your own order record: a try is
  written on the order before a provider is asked. `examples/postgres-state.ts` is there to copy for a gateway on several
  machines. An earlier candidate had it in the package as `bridrail-fintech/postgres`.
- `checkoutRoute(…).settle(id)`, for orders whose customer never came back.
- The gateway counts requests: `requestsPerMinute`, 600 for each caller by default.

**If you already use the checkout**, nothing has to change, and three things are worth it:

- Fulfil when an order *turns* paid: `status === 'paid' && before !== 'paid'`. `save` may be called again for a paid order.
- With several servers, return `false` from `save` when the order changed since `was`. Give the order a `version` for that.
- Attempts have new fields (`next`, `back`, `again`, `asking`). Keep the list as it is given.
- `save` is called once more for each payment, before the provider is asked. If it fails, no payment is started.
- For the gateway: an `idempotencyKey` now belongs to the caller who sent it. Your backend's own key works as before.

Fixed since the first candidate:

- **A paid order could turn back to open** when a webhook arrived while another payment was being started, or when two
  servers wrote at once.
- **Two reservations were both taken** when a customer finished with two pay-later companies.
- **A second payment was not reported** when it came after the order was already paid.
- **After a lost answer, an older payment for the same order was taken for the new one.**
- "Nothing was taken" was shown while the provider could not be reached. Nobody knew that.
- One provider that was away hid a payment made with another, and made paid orders unreadable.
- A process that died while starting a payment blocked that order for a day, and one that died while writing `FileState`
  blocked everybody until its lock was deleted by hand.
- A provider that hangs is no longer asked three times: the customer waits for one timeout, not for several.
- A key chosen by one agent could show it, or block, the payment of another.
- A template that stood in the page before it was given an order threw an error.
- `<fr-methods>` measured itself 60 times a second for as long as it was on the page.

- A method that belongs to one country, such as KNET, is no longer routed for another currency.
- An agent can no longer return more than was paid through a provider that forgets earlier refunds. *(That was not true for a payment
  with two ids. It is since 0.2.0.)*
- A simulation no longer reports an outage that only the mock provider could foresee.

First version.

- `payment()`: one function, configured by the environment.
- One contract of 14 operations, and one engine for MCP, REST and the command line.
- MCP server over stdio and HTTP, for revision 2026-07-28 and earlier ones.
- For agents: grants, limits, signed approvals, simulation, replay protection and an audit log. `llms.txt` and a skill.
- `Payments`: create, retrieve, capture, void, refund, saved cards, webhooks.
- Connectors: Moyasar, Tap, HyperPay, PayTabs, MyFatoorah, Paymob, Checkout.com, Amazon Payment Services, iyzico,
  Thawani, noon, Tabby, Tamara, Geidea, ClickPay, Paylink and Al Rajhi Bank. Tested against fixtures; not yet run in any provider's sandbox.
- Routing by rule, priority, weight, cost and latency, with circuit breakers and safe failover.
- Idempotency with a pluggable store, in memory or in files.
- Optional HTTP gateway with an OpenAPI document and Prometheus metrics.
- `bridrail-fintech/web`: webhook routes for Next.js, Hono, SvelteKit, Fastify, NestJS, Express and others.
- Typed clients for Python, Go, Rust, PHP, Java and Ruby, generated from the contract.
- Randomized tests of webhooks, amounts, the engine and MCP.
- Command line: every operation, and `providers`, `doctor`, `simulate`, `pay`, `serve`, `mcp`, `approve`, `audit`, `new-connector`.
- `bridrail-fintech/testing`: the conformance suite, for connectors of your own.
