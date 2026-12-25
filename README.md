<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="packages/brand/logo/bridrail-by-brdgpay-white.svg">
    <img src="packages/brand/logo/bridrail-by-brdgpay.svg" alt="Bridrail by BrdgPay" height="38">
  </picture>
</p>

**The open foundation for payments in the Middle East.**

Bridrail is an open source payments SDK (Apache-2.0) by BrdgPay, for developers who sell in the Middle East. You connect your app once, and take payments through 17 payment providers in 11 countries, on your own server, with your own accounts and keys. mada in Riyadh, KNET in Kuwait, Meeza in Cairo: you write the same call.

- **The widest set of Middle East connectors we have found in a TypeScript library.** [Our search of GitHub and npm](https://rails.brdgpay.com/en/compare), 24 December 2026.
- **Arabic is a first language here.** Eight checkout templates, built right to left, and documentation of equal depth in both languages.
- **Seven programming languages.** TypeScript directly; Python, Go, Rust, PHP, Java and Ruby through a small server that you run.
- **Nothing else comes along.** Zero runtime dependencies, and no server of ours between you and your provider.

Bridrail is built at Misraj Fintech and published by BrdgPay. It brings together what we learned across a number of projects, in one project that is open to everyone. [Why it exists](https://rails.brdgpay.com/en/about)

Bridrail's site is [rails.brdgpay.com](https://rails.brdgpay.com). [brdgpay.com](https://brdgpay.com) is the site of BrdgPay, its publisher.

[العربية](README.ar.md)

![Status: 0.2.1, on npm](.github/assets/badge-status.svg) ![Connectors: 17, Experimental](.github/assets/badge-connectors.svg) ![Node.js: 20.19 or later](.github/assets/badge-node.svg) [![Licence: Apache-2.0](.github/assets/badge-licence.svg)](LICENSE)

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset=".github/assets/demo-still.svg">
  <img src=".github/assets/demo.svg" alt="Simulation. Your app asks for one payment. Provider A refuses the connection, so nothing was processed. The router goes on to provider B, which creates the payment." width="100%">
</picture>

When one provider is down, the next one takes the payment. If provider A was never reached, nothing was charged, so provider B may try. If A's answer was lost, the customer may already have been charged, so Bridrail stops and tries nobody else. The picture is a simulation, and [`docs/examples/failover.mjs`](docs/examples/failover.mjs) runs both cases with the real router and prepared answers.

> [!NOTE]
> Version 0.2.1 is on npm, and the Python client is on PyPI. Every connector passes its tests against prepared answers, built from documentation, official SDKs and open source clients, and the first recorded sandbox payment is still open: make one with your own test keys before you rely on a connector, and it can be yours.

## Install

Bridrail comes as two packages, `bridrail-fintech` and `bridrail-fintech-checkout`, with no runtime dependencies. You need Node.js 20.19 or later.

In the folder of your project, run:

```sh
npm install bridrail-fintech
npx bridrail-fintech --version
```

The second command prints `0.2.1`. Write the full name after `npx`: the installed command is also called `bridrail`, but on npm that shorter name is not ours. To build your payment page by chat, there is a third package, [`bridrail-fintech-mcp`](packages/mcp/README.md). [Installation](packages/content/docs/en/installation.mdx) covers pnpm, Yarn and the checkout package.

## Your first payment

Save this as `first-payment.mjs`. The `mock` provider is built in and plays both the bank and the customer, so you need no account, no network and no money.

```js file=first-payment.mjs run
import { Payments, isPaid } from 'bridrail-fintech';

const payments = new Payments({ provider: 'mock' });
const order = { reference: 'order-1001', amount: 15000, currency: 'SAR' }; // SAR 150.00

const created = await payments.create({
  ...order, returnUrl: 'https://shop.example/return', idempotencyKey: order.reference,
});
console.log(created.status, created.nextAction.type); // send the customer to nextAction.url

const current = await payments.retrieve(created.id); // ask the provider, do not trust the return
console.log(current.status, isPaid(current, order)); // fulfil only when this is true
```

`node first-payment.mjs` prints:

```text
requires_action redirect
succeeded true
```

For a provider's sandbox, take the name out of the code, write `new Payments()`, and set the environment:

```sh
export PAYMENT_PROVIDER=moyasar
export MOYASAR_SECRET_KEY=sk_test_...
npx bridrail-fintech doctor
npx bridrail-fintech simulate --amount 15000 --currency SAR --reference order-1001
```

`doctor` checks that the keys are there and well formed. `simulate` shows the request that would be sent. Neither contacts a provider. The [quickstart](packages/content/docs/en/quickstart.mdx) goes on from here.

## Providers

Seventeen providers in eleven countries, all **Experimental**.

| Provider | Status | Countries | How the customer pays | Refunds |
| --- | --- | --- | --- | --- |
| Moyasar | Experimental | SA | Provider's page | Full and partial |
| Tap Payments | Experimental | SA AE KW BH QA OM JO EG | Provider's page | Full and partial |
| PayTabs | Experimental | SA AE EG OM JO KW IQ MA QA | Provider's page | Full and partial |
| HyperPay | Experimental | SA AE JO EG BH KW QA OM | Form in your page | Full and partial |
| MyFatoorah | Experimental | KW BH JO OM AE SA QA EG | Provider's page | Full and partial |
| Paymob | Experimental | EG SA AE | Provider's page | Full and partial |
| Checkout.com | Experimental | AE SA KW BH QA OM JO EG | Provider's page | Full and partial |
| iyzico | Experimental | TR | Provider's page | Full and partial |
| Thawani Pay | Experimental | OM | Provider's page | Full only |
| Amazon Payment Services (PayFort) | Experimental | AE SA EG JO KW QA OM BH | Provider's page, by form post | Full and partial |
| noon payments | Experimental | AE SA EG | Provider's page | Full and partial |
| Tabby (pay in 4) | Experimental | SA AE KW | Provider's page | Full and partial |
| Tamara | Experimental | SA AE KW BH OM | Provider's page | Full and partial |
| ClickPay | Experimental | SA | Provider's page | Full and partial |
| Al Rajhi Bank (neoleap) | Experimental | SA | Provider's page | Full only |
| Geidea | Experimental | SA EG AE | Provider's page | Full and partial |
| Paylink | Experimental | SA | Provider's page | In its dashboard only |

Countries are ISO codes, as the connectors name them. Currencies, payment methods and known limits: `npx bridrail-fintech providers tap`.

**Planned**: Network International, Telr, Fawry, SkipCash, SADAD Qatar, ZainCash, Qi, First Iraqi Bank, FastPay, PayTR and Hesabe.

Your bank is missing? [One file and one test](packages/content/guides/en/write-a-connector.mdx) add it. Bridrail is not affiliated with any company named here, and none of them has endorsed it.

## How it is built

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/architecture-dark.svg">
  <img src=".github/assets/architecture-light.svg" alt="Your code calls Payments directly. REST, MCP and the command line go through the engine, which checks permission, limits and approval and writes an audit log. Payments then uses one of 17 connectors, each with your account at that provider." width="100%">
</picture>

- **`Payments`** checks the request, keeps the idempotency key, retries, routes and fails over.
- **A connector** is one file for one provider. It turns the shared request into the provider's, and the answer back.
- **The engine** is optional. It serves other languages over REST, and AI agents over MCP, with limits and an audit log.
- **The checkout** is a separate, optional package with web and React components in Arabic and English, right to left by design. Its status is Experimental.

There is no server of ours in this picture. The money goes from the customer to your provider to you, and Bridrail holds no money, no card numbers and no ledger. [Architecture](packages/content/docs/en/architecture.mdx)

## Money safety

Six rules. The rest of the documentation is these, looked at closely.

1. **Amounts are whole minor units.** `15000` is SAR 150.00 and KWD 15.000.
2. **Give every change an `idempotencyKey`.** Keys live for 24 hours. The default store is memory and forgets on a restart. Use [a store that lasts](packages/content/docs/en/idempotency.mdx) before you go live.
3. **After `ambiguous_outcome`, find out what happened.** Do not try again, and do not switch provider. [Why](packages/content/docs/en/unknown-outcomes.mdx)
4. **Verify webhooks on the raw bytes,** before anything parses the body. [Webhooks](packages/content/docs/en/webhooks.mdx)
5. **Fulfil only when `isPaid(payment, order)` is true** and you have not refunded the order.
6. **Keep secret keys on the server.**

And three habits that keep it that way:

- **Let a person approve refunds by an AI assistant.** It can never return more than was paid, but it can pay back the wrong customer. [Payments by an AI assistant](packages/content/docs/en/agents.mdx)
- **Record every refund with your own order.** One that somebody makes in a provider's dashboard may never be known here. [Refunds](packages/content/docs/en/refunds.mdx)
- **Leave `--yes` out of saved commands,** so that a person is asked before real money moves. [Going live](packages/content/docs/en/going-live.mdx)

Bridrail is built to keep raw card numbers away from your server. Compliance with PCI DSS and with a regulator's rules stays with you, as it does with any library. [What stays with you](packages/content/docs/en/security.mdx)

## With an AI assistant

There are two ways, and they have nothing to do with each other. A **coding assistant** builds your payment page while you describe it. A **shop assistant** takes payments for your customers, within a limit you set.

**To build with Codex, Cursor or another coding assistant**, connect the Bridrail MCP server. It gives the assistant the documentation, the provider list, tested code and simulated payments. It cannot move money, call a provider or accept a key. It runs from this repository and needs Node.js 22.18 or later and pnpm:

```sh
pnpm install
pnpm --dir packages/mcp build
```

Then add this to the MCP settings of your assistant. Many clients read this form:

```json
{ "mcpServers": { "bridrail": { "command": "node", "args": ["/path/to/bridrail/packages/mcp/dist/stdio.js"] } } }
```

[Setup for Cursor, VS Code, Codex and Gemini CLI](packages/mcp/README.md)

**Skills** teach a coding agent to integrate payments and to check its own work. Copy the one you need to the folder that your agent reads skills from, for example `.agents/skills/`:

```sh
mkdir -p .agents/skills
cp -r /path/to/bridrail/skills/bridrail-integrate .agents/skills/
```

There are [six skills](skills/README.md): integrate, checkout, webhooks, add a provider, debug and go live.

**To let an assistant take payments**, run the SDK's own gateway, set a limit, and name a person who approves larger amounts. Read [Payments by an AI assistant](packages/content/docs/en/agents.mdx) first.

## What is in this repository

| Path | What it is |
| --- | --- |
| [`sdk/`](sdk) | The source of the SDK and of the checkout |
| [`vendor/`](vendor) | The three npm packages as files, the same bytes as version 0.2.1 on npm |
| [`integrations/`](integrations) | Connections to stores and business software |
| [`packages/builder/`](packages/builder) | The code generator behind the studio |
| [`packages/content/`](packages/content/README.md) | Documentation and guides in English and Arabic |
| [`packages/mcp/`](packages/mcp/README.md) | The MCP server |
| [`skills/`](skills/README.md) | Skills for coding agents |
| [`packages/brand/`](packages/brand/README.md) | The logo and its rules |

The links here lead to files, so they also work in a copy on your computer.

## Contributing

The most useful contribution is a **sandbox run**: a test account with one provider and about ten minutes give a connector its first recorded proof. You can also fix a typo, improve a guide, review the Arabic text or write a connector. [CONTRIBUTING.md](CONTRIBUTING.md) has the path for each. [Good first issues](docs/good-first-issues.md) lists small ones.

## Help and security

- **A question or a defect:** [SUPPORT.md](SUPPORT.md) says which channel fits.
- **A weakness:** report it in private, never in a public issue. [SECURITY.md](SECURITY.md)
- **A payment that is stuck:** ask your provider. Bridrail sees none of your payments.

## Licence and names

The code is licensed under [Apache-2.0](LICENSE). You may use it in commercial products. The licence gives no right to the name or the logo: see [TRADEMARK.md](TRADEMARK.md). No registration of the name is claimed.

The names of payment providers and card networks belong to their owners. They appear here only to say which connectors exist.
