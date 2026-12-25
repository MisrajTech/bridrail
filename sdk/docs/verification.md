# What is verified

| Level | Meaning | Today |
| --- | --- | --- |
| Implemented | The code exists | 17 connectors |
| Fixture-tested | Behaves correctly when the provider answers as documented | 17 connectors |
| Simulator-tested | A whole shop buys through it, against a stand-in we wrote ourselves | 6 connectors |
| Sandbox-verified | A payment went through the provider's own sandbox, with a report here | **none** |
| Production-verified | A merchant reports real payments, with evidence | **none** |
| Mocked | The `mock` provider: offline, for trying the library | 1 |

The registry test fails if a provider claims a level above "fixture-tested" without evidence.

## What the fixtures rest on

They were written from official documentation, official SDKs and the upstream connectors in
[`registry/provenance.json`](../registry/provenance.json). Three weak points follow:

- **Signatures are checked against the documented formula, not against a signature the provider made.** For Paymob, the
  signed text also matches its published worked example, and iyzico's own SDK agrees with ours. Seven more agree with
  [other people's libraries](verification/signatures-2026-12-23.md), which share some of their origins with ours.
- **Undocumented behaviour is unknown.** Each provider's open questions are in [Known limits](providers.md#known-limits).
- **Upstream projects can share a mistake.**

## What is known about the surfaces

| Claim | Evidence |
| --- | --- |
| MCP `2026-07-28` and the handshake before it work with other people's software | The official `@modelcontextprotocol/client` 2.6.0 and `@modelcontextprotocol/sdk` 1.32.3 listed and called tools over stdio and HTTP on 2026-12-23. Not repeated in CI, to keep them out of the dependencies |
| An agent can work without provider documentation | [Three language-model agents](verification/agents-2026-12-23.md) used the MCP server without our documentation: one planned, one worked through a messy queue, one tried to break the limits. On the `mock` provider |
| A developer's agent can add the checkout with the package alone | [A fourth one did](verification/agents-2026-12-23.md), in 36 lines, against practice providers |
| An authorized agent executes through the SDK's engine | `examples/demos/3-agent-executes.mjs`, on the offline `mock` provider. **Not yet on a provider's sandbox** |
| A changed webhook is refused, or changes nothing | `test/fuzz.test.ts`: random changes to a genuine webhook of every connector, with a fixed seed. It found that Tap and Paymob do not sign your reference |
| One integration works with every provider | [Seven configurations, one compiled shop, a real browser](verification/store-2026-12-23.md), against practice providers. **Not against real ones** |
| The checkout works in every framework | `packages/checkout/test/frameworks.mjs`: Vue, Svelte, Angular and plain HTML each took a payment in Chrome; the example shop is React and Next.js |
| The checkout templates fit every width, language and currency of the Gulf | [824 pictures each in Chrome and WebKit](verification/templates-2026-12-23.md). No phone and no Firefox yet |
| A card is read correctly while it is typed | [157 mada BINs, 900,000 prefixes and 200,000 numbers](verification/cards-2026-12-23.md), and typed key by key in Chrome and WebKit. The form was a practice one. **No provider's own form has been run** |
| A card typed in the checkout is paid, refused or sent to the bank | [Ten checkouts, every end](verification/entry-2026-12-23.md): Moyasar's real form in a browser with a network of ours, stand-ins for Tap's and Checkout.com's. **No provider's server, no real card and no Apple Pay** |
| The clients behave the same in six languages | `npm run test:clients`: one scenario, one real gateway. Laravel, Spring and Rails code has not been run |
| The Docker image works | **Not built yet** where this was written. CI builds and starts it |
| Limits, approvals and replay hold | `test/engine.test.ts`, including parallel requests |
| The stores for files, PostgreSQL and Redis hold | [`test/stores.test.ts`](../test/stores.test.ts), on a real PostgreSQL 16 and Redis 7 on 2026-12-24, and in CI |
| The problems found in the first candidate are gone | `test/issues.test.ts`, `packages/checkout/test/issues.test.ts` and `issues.mjs`: one test for each |

## Verify one yourself

```sh
npm ci && npm run build
MOYASAR_SECRET_KEY=sk_test_… npm run sandbox -- moyasar
```

It creates a payment, waits while you pay with a test card, checks status, amount and reference, refunds part of it, and
writes a report without secrets to `docs/verification/`. To record it, follow
[`skills/sandbox-validation`](../skills/sandbox-validation/SKILL.md).

Without your own computer: the "Provider sandbox" workflow in `.github/workflows/sandbox.yml` does the first half, up to
the payment page, with keys from your repository's secrets.

Good first candidates: **Moyasar**, **Tap** and **Checkout.com**, which cover three different kinds of authentication and
webhook proof.
