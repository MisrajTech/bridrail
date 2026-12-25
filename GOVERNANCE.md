# Governance

**Maintainers** review, merge and release. They decide in the open, on issues and pull requests, by agreement. If they cannot agree, a majority of them decides.

[MisrajTech](https://github.com/MisrajTech) maintains the project. Contact: [hello@misraj.ai](mailto:hello@misraj.ai).

## Who may do what

| Role | May | How somebody gets it |
| --- | --- | --- |
| Contributor | Open issues and pull requests, review, answer questions | By doing it |
| Maintainer | Merge, release, moderate | Sustained good contributions, and the present maintainers agree |
| Owner | Name maintainers, hold the accounts and the name | BrdgPay, which publishes the project |

No number of commits makes somebody a maintainer by itself. A maintainer may step down at any time.

## Changes that need two approvals

One of the two comes from somebody who did not write the change.

| Change | Why |
| --- | --- |
| In the SDK: `http.ts`, `client.ts`, `idempotency.ts`, `money.ts`, and whatever verifies webhooks | They decide whether money can move twice, and whom to believe |
| A new packed file in `vendor/` | Everything here runs against it |
| Advice about retries, refunds, fulfilment or webhooks in a page or a skill | People and agents copy it |
| A new tool in `packages/mcp`, or a change to how it refuses secrets | It promises that it cannot move money |
| Workflows in `.github/workflows/` | They hold the way to production |
| A new major version | It can break everybody's code |

While there is only one maintainer, a second approval is impossible. Such a change then waits in public for at least 72 hours before it is merged.

## What cannot be bought

- A provider cannot pay for a place in the routing defaults, in the order of the documentation or in the list of providers.
- A maintainer who works for a payment provider says so, and does not decide alone about that provider or its competitors.
- Everything in this repository stays under Apache-2.0. Features are not moved to a paid product.

## Changes to these rules

They are made by pull request, like any other change, with two approvals.
