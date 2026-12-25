# Governance

**Maintainers** review, merge and release. MisrajTech maintains the project; the contact is
hello@misraj.ai. Someone becomes a maintainer after sustained good contributions, when the current ones agree.

**Decisions** are made in the open, on issues and pull requests, by agreement. If that fails, a majority of maintainers
decides.

**Two approvals**, one from someone who did not write the change, are needed for: `http.ts`, `client.ts`,
`idempotency.ts`, `money.ts`, anything that verifies webhooks, and a new major version. While there is only one
maintainer, such a change waits at least 72 hours in public before it is merged.

**Conflicts of interest.** A maintainer who works for a payment provider says so, and does not decide alone about that
provider or its competitors. Providers cannot pay for a place in routing defaults, documentation order or the registry.

**The open-source promise.** Everything in this repository stays under Apache-2.0. Features are not moved to a paid
product.
