# Contributing

The most useful contribution right now is a **sandbox run**: seventeen connectors need one, and it takes a test account and
ten minutes. See [`docs/verification.md`](docs/verification.md).

## Set up

Node.js 22.18 or later, because the tests run TypeScript directly.

```sh
npm ci
npm test           # a few seconds
npm run check      # everything CI runs
```

[`AGENTS.md`](AGENTS.md) says where things are and which rules do not bend.

## Changes

- **A provider:** follow [`docs/connectors.md`](docs/connectors.md). One provider per pull request.
- **A bug:** write the failing test first.
- **The core:** open an issue before you write code. The core stays small, and `npm run budgets` enforces it.
- **A dependency:** the answer is almost certainly no.

State where every fact about a provider comes from. If you adapted code, record it as
[`skills/license-and-provenance`](skills/license-and-provenance/SKILL.md) describes. Never commit credentials, even
expired test ones.

Code written with AI is welcome under the same rules. You are its author: read it, and be able to explain it.

By contributing you agree to license your work under Apache-2.0. Sign off your commits (`git commit -s`) to certify the
[Developer Certificate of Origin](https://developercertificate.org).
