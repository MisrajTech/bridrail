# Contributing

You can help with one corrected word, a better Arabic sentence, a sandbox run or a whole connector. Pick any step below. You do not have to climb them in order.

## What is needed most

**A sandbox run.** 17 connectors pass their tests against prepared answers. None has met its provider's own test system. If you have a test account with one of them, you can change that in about ten minutes.

The source of the SDK is in [`sdk/`](sdk). From the root of this repository:

```sh
cd sdk
npm ci && npm run build
MOYASAR_SECRET_KEY=sk_test_... npm run sandbox -- moyasar
```

It creates a payment, waits while you pay with a test card, checks the result, refunds a part and writes a report without secrets. Moyasar, Tap and Checkout.com are good first ones, because they prove themselves in three different ways.

You can also do a run by hand, in a project of your own. Install `bridrail-fintech` from npm, set your test keys, run `npx bridrail-fintech pay`, and report what happened.

## The ladder

| Step | Where to begin | What makes it ready to merge |
| --- | --- | --- |
| **Fix a typo** | Every page of the docs and guides is one file: `packages/content/<kind>/<language>/<page>.mdx`. GitHub's pencil button is enough | The sentence is right. No issue needed |
| **Improve a guide** | Follow the guide on your own computer. Then change what misled you | `pnpm --filter @bridrail/content test` passes. English and Arabic say the same |
| **Review the Arabic** | `README.ar.md` and the pages under `packages/content/`. `packages/content/data/glossary.json` has the terms | You say whether it is your native language. Code stays as it is |
| **Write an adapter** | [Provider adapter template](docs/provider-adapter-template.md) and [Write a connector](packages/content/guides/en/write-a-connector.mdx) | One provider, one file, one test. A source for every fact |
| **Become a maintainer** | There is no form. [GOVERNANCE.md](GOVERNANCE.md) says how it happens | Sustained good contributions, and the present maintainers agree |

Not sure where to start? [Good first issues](docs/good-first-issues.md) are small, and each one says how to check the result.

## Set up

Node.js 22.18 or later and pnpm. `corepack enable` gives you the right pnpm version.

```sh
pnpm install
pnpm --filter @bridrail/content test
node .github/scripts/check-markdown.mjs --samples
node .github/scripts/check-translations.mjs
```

`pnpm build` builds the MCP server and its npm package. `pnpm test` runs all tests of `packages/`. CI does both for every pull request.

The other pages of [rails.brdgpay.com](https://rails.brdgpay.com) are not in this repository. Found a mistake on one? Open an issue.

[AGENTS.md](AGENTS.md) says where things are and which rules do not bend. They hold for people too.

## Three things every contribution needs

- **A source for each fact about a provider.** A link to its documentation, or the project you took it from, with its licence.
- **No credentials.** Not in code, tests, issues or pictures. Not even expired test keys.
- **A signature.** `git commit -s` certifies the [Developer Certificate of Origin](https://developercertificate.org). Your work is then licensed under Apache-2.0, like the rest.

Code written with AI is welcome under the same rules. You are its author: read it, and be able to explain it.

## Changes that need more

- **A sample in a page** has to run. Mark it with `file=<name>.mjs run` and put its output in a `text` block after it.
- **English and Arabic are equal.** If you change one and cannot write the other, say so in the pull request. Somebody else can add it before the merge.
- **The SDK** is changed in `sdk/`, with a failing test first. `vendor/` holds the packages packed from it, and [AGENTS.md](AGENTS.md) says how to pack them again.
- **A change that touches money** needs two approvals: see [GOVERNANCE.md](GOVERNANCE.md).
- **A new dependency** needs a reason in the pull request. In the SDK, a new runtime dependency will almost certainly be refused.

## What we do not promise

We name no time for an answer. A small pull request with a test and a source is the easiest to review.

Everybody here follows the [code of conduct](CODE_OF_CONDUCT.md).
