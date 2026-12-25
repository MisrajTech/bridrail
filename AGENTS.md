# Working in this repository

For coding agents and people who change what is here: the rules, the map and the commands. The rules hold for everybody.

To *use* the SDK in your own project, read [`skills/`](skills/README.md) or the [documentation](packages/content/docs/en/introduction.mdx) instead.

## Commands

Node.js 22.18 or later, and pnpm through `corepack enable`.

```sh
pnpm install
pnpm build                                          # the MCP server and its npm package. The tests need it once
pnpm test                                           # every package
pnpm typecheck
pnpm --filter @bridrail/content test                # runs every sample in the English docs and guides
pnpm --filter @bridrail/mcp test                    # the MCP server and the skills
node .github/scripts/check-markdown.mjs --samples   # links and samples of the READMEs and docs/
node .github/scripts/check-translations.mjs         # the Arabic README against the English one
```

## Where things are

| Path | What it is |
| --- | --- |
| `sdk/` | The source of the SDK, its command line and gateway, its six language clients, and the checkout in `sdk/packages/checkout` |
| `vendor/` | The three npm packages as they are published, 0.2.1. Everything else here runs against the two from `sdk/`. `earlier/` has the older ones, from npm. Never edit them by hand |
| `packages/content/` | Docs and guides as MDX, and `data/` with the navigation, the glossary and the list of integrations |
| `packages/builder/` | The design of a payment page and the code generator behind the studio |
| `packages/mcp/` | The MCP servers. The website offers the read-only one over HTTP |
| `packages/brand/` | The logo. Never redraw it and never set it in a font |
| `integrations/` | Connections to stores and business software |
| `skills/` | Skills for agents that integrate the SDK |

The website [rails.brdgpay.com](https://rails.brdgpay.com) is not in this repository.

Generated, so change the source and not the file: `packages/mcp/data/`, `packages/builder/src/registry.ts`, `sentences.ts` and `templates.ts` beside it, and `.github/assets/` (from `.github/scripts/build-assets.py`).

## Rules that do not bend

1. **The SDK is the source of truth.** Every feature, method, option, provider, status, error and sample that you write traces to a file in `sdk/`. Read it, do not remember it.
2. **Status words:** `Available`, `Experimental`, `Planned`, everywhere. All 17 connectors are Experimental: tested against prepared answers, none in a provider's sandbox. 11 more providers and .NET are Planned. The three npm packages and the Python package on PyPI are published since 0.2.0. `npm view bridrail-fintech version` says what is newest. The clients for Go, Rust, PHP, Java and Ruby are in no registry.
3. **The packages** are `bridrail-fintech`, `bridrail-fintech-checkout` and `bridrail-fintech-mcp` on npm, and `bridrail-fintech` on PyPI, imported as `bridrail`. In prose the product is Bridrail, without ® or ™.
4. **Write `npx bridrail-fintech`,** and never `npx bridrail` or `npx bridrail-mcp`: on npm those names are not ours. For a command whose name is not its package's, such as `bridrail-fintech-checkout-studio`, write `npx --no-install`.
5. **Never invent** customers, testimonials, numbers, benchmarks, certifications, partners, people, contacts or response times. An unknown goes to `OPEN_QUESTIONS.md` with a proposed default, never as a guess on a public page.
6. **Provider names are not endorsements.** Name only providers that are in the code, with their status and a notice of non-affiliation.
7. **Never claim compliance** with PCI DSS or a regulator. A statement about a rule cites the official source and the date on which it was read.
8. **Every sample runs.** Mark it `file=<name>.mjs run` and show its real output.
9. **No credentials,** not even expired test keys. Never contact a provider unless a person asks for it with keys of their own.
10. **Licensed fonts stay out of Git.** Graphik Arabic is commercial.
11. **Do not deploy, publish, change DNS or submit to a registry** unless the owner has asked for that step. Enable no paid service without asking.

## Money safety, in docs, skills and samples

- Whole minor units, and an idempotency key on every change.
- Webhooks are verified on the raw bytes.
- After `ambiguous_outcome`: no retry and no other provider.
- Fulfil only on `isPaid(payment, order)`.
- No secret in client code.

## Usual tasks

- **Change a page:** edit the English and the Arabic file, then run the content tests.
- **Change the README:** edit `README.md` and `README.ar.md`, then record the new hash with `node .github/scripts/check-translations.mjs --update README.ar.md`.
- **Found a defect in the SDK:** open an issue with the label `area: sdk` and a script that shows it. If a user has to work around it, add it to `packages/mcp/src/known-issues.ts`.
- **Fix the SDK:** a failing test comes first. Then pack it again:
  1. `npm pack --pack-destination ../vendor` in `sdk`, and `npm pack --pack-destination ../../../vendor` in `sdk/packages/checkout`.
  2. `pnpm install`.
  3. `node packages/builder/scripts/registry.ts`, and `npm run sync` in `integrations`.
  4. A file in `vendor/` whose version is on npm never changes any more. A change after that needs a new version: [PUBLISHING.md](sdk/PUBLISHING.md).
- **Release the packages:** [PUBLISHING.md](sdk/PUBLISHING.md).

## Voice

An idea in every headline, and a first sentence that says who does what. Confident and exact, with short sentences and plain words. Explain a term before you use it. Say a limit once, in the right place, as a badge or one line and without apology. No em dashes, no empty praise, no unproven rankings or numbers.

**Arabic** is written from the meaning in clear modern standard Arabic for a Saudi or Egyptian engineer, never line by line from English, and at the same depth. SDK, webhook, API and code stay in Latin script, isolated with `<bdi>` or `dir="ltr"`. "Bridrail" stays Latin. Western digits, no letter-spacing. The terms are in `packages/content/data/glossary.json`.

## Done

"Done" means that the command was run and its output read.
