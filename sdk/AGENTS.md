# Working in this repository

For agents and people who change the code. To *use* the library, read [`llms.txt`](llms.txt) instead.

## Commands

```sh
npm ci
npm test               # a few seconds; runs the TypeScript directly (Node.js 22.18 or later)
npm run generate       # after changing src/contract.ts, a connector or registry/research.json
npm run test:clients   # the clients, for the languages you have tools for
npm run check          # everything CI runs; must pass before you call something done
```

## Where things are

| | |
| --- | --- |
| `src/contract.ts` | Every operation, once. Tools, routes, commands, schemas and references are made from it |
| `src/engine.ts` | Runs operations for MCP, REST and the command line: permission, limits, approval, attempts, audit |
| `src/policy.ts`, `src/audit.ts`, `src/state.ts` | Grants and approvals; the audit log's chain; files for attempts, counters and that log |
| `src/idempotency.ts`, `src/refunds.ts` | Which attempt a request is, and what was given back of each payment. Both live in the `store` |
| `src/store.ts` | Stores that last: `files.ts`, `postgres.ts`, `redis.ts`. Never imported by the core |
| `src/browser.ts` | What a page may import. Nothing in it may need Node.js |
| `src/mcp.ts`, `src/gateway/`, `src/cli.ts` | Surfaces. They translate, and decide nothing |
| `src/web.ts` | Webhook routes for web frameworks |
| `packages/checkout/` | The optional checkout: `rules.ts` holds what payments mean for an order and nothing else, `server.ts` asks providers and saves, `headless.ts` keeps the state, `elements.ts`, `island.ts` and `templates.ts` only draw. `card.ts` keeps what a provider's card form reports, `forms.ts` starts the forms of the payment companies and is loaded when one is shown, `logos.ts` has the marks of the networks (from `data/logos`, `npm run logos`) and is imported by the shop, `cards.ts` reads the first digits of a card and is imported by nobody else here; its lists come from `data/cards.json` (`npm run cards`). No field for a card number may be added outside `demo-frame.ts`. `lab.ts` is a pretended shop: never import it from the others. Its own tests: `npm run checkout` |
| `examples/store/` | The shop that proves it. `browser-test.mjs` buys through every provider |
| `clients/` | Six languages. `scripts/clients.mjs` writes the typed part; HTTP and signatures are by hand |
| `src/client.ts` | `Payments`: what applications use, and what the engine calls |
| `src/connectors/*.ts` | One provider per file |
| `test/issues.test.ts` | One test for each problem that was found and fixed, by its number |
| `test/fixtures/` | One conformance fixture per connector (older ones are in `test/fixtures.ts`) |

Generated, never edited: `src/registry.ts`, `src/connector-options.ts`, `src/version.ts`, `openapi.json`, `schemas.json`,
`policy.schema.json`, `llms.txt`, `docs/operations.md`, `docs/providers.md`, `docs/saudi-arabia.md` (from `registry/saudi-arabia.json`), `registry/providers.json`,
`skills/accept-payments/SKILL.md`, and in `clients/` every file that says so in its first line.

## Rules that are not negotiable

1. A change whose outcome is unknown is never repeated and never sent to another provider. The one exception is the same request
   with the same key at a provider that documents it recognises keys (`capabilities.idempotent`).
2. No rule in a surface. If REST needs a check, MCP needs it too, so it goes in the engine.
3. No runtime dependency.
4. The refunds of one payment never come to more than was paid, whoever asks, and one without an answer counts as made.
5. No card numbers, anywhere. No secret in an error, a log, a tool result or a test.
6. A status or answer the code does not know is `unknown`, not a guess.
7. No claim without evidence. "Implemented" is not "sandbox-verified": see [`docs/verification.md`](docs/verification.md).
8. Never run live transactions, and never use someone's credentials without being asked to.

## Usual tasks

- **Add a provider:** `node src/cli.ts new-connector <id>`, then [`docs/connectors.md`](docs/connectors.md) and [`skills/`](skills/README.md).
- **Change what is known about the Saudi market:** `registry/saudi-arabia.json`, with the date you looked, then `npm run generate`.
- **Add an operation:** an entry in `src/contract.ts`, a case in `src/engine.ts`, `npm run generate`. Every surface has it then.
- **Fix a bug:** the failing test first.
