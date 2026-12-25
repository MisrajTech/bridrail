# How it compares

From public pages, read on 2026-12-23. Vendors change, and their own claims are marked as such. Corrections are welcome.

| | Bridrail | [MoneyHash](https://moneyhash.io) | [Wathba](https://wathba.sa) | [Hyperswitch](https://github.com/juspay/hyperswitch) | [PayKernel](https://github.com/paykernel/paykernel) | [@rawasi/payments](https://github.com/rawasijs/rawasi) |
| --- | --- | --- | --- | --- | --- | --- |
| What it is | Library, with an optional gateway | Hosted platform | Hosted platform for agents, launching | Platform to host yourself | Library | Library |
| Source | Apache-2.0 | closed | closed; its plugin is Apache-2.0 | Apache-2.0 | MIT | MIT |
| Between you and the provider | nobody | MoneyHash | Wathba | your own servers | nobody | nobody |
| Providers | 17 regional | 400+ (its claim) | with Moyasar, announced | many, few regional | few regional | Saudi |
| Tabby and Tamara | ✓ | not checked | – | Tamara, in its connector service | – | ✓ |
| Routing and failover | ✓ | ✓, with A/B tests | – | ✓ | not checked | – |
| MCP server | ✓, yours | ✓, theirs | ✓, theirs | not checked | not checked | not checked |
| Limits, signed approvals and audit for agents | ✓ | none found in public docs | none found; "every connection gets full agent access" | not checked | not checked | not checked |
| Languages | TypeScript, and six typed clients | web, mobile and server SDKs | through agents | REST and SDKs | TypeScript | TypeScript |
| Card vault, network tokens | – | ✓ | – | ✓ | – | – |
| Subscriptions | – | ✓ | – | ✓ | not checked | – |
| Payouts | – | ✓ | – | ✓ | – | – |
| Dashboard and analytics | – | ✓ | ✓, announced | ✓ | – | – |
| Proven with real sandboxes | **not yet** | live customers | – | live customers | recorded for Paymob and Moyasar | HyperPay in use by a store |

## Choose something else when

- you need **card vaulting, subscriptions, payouts or a dashboard** now: a platform has them, and this does not;
- you need **a hundred providers**: this has seventeen;
- you need something **proven in production today**: this is not. See [verification.md](verification.md).

## Choose this when

- you want to keep your **contracts, credentials and data** between you and your providers, with no fee per payment and
  nobody else who can be down;
- **agents** will touch money, and you want to decide what they can do and be able to prove what they did;
- you need regional details done carefully: three-decimal currencies, mada and KNET, instalments, and signatures that
  leave something out.

## What was considered and left out

| Idea | Why not |
| --- | --- |
| Vault and network tokens | They make whoever runs them a card data environment. The library's strongest property is that it has none |
| Trying another provider after a decline | With hosted pages the customer tries again on the page. A saved card only works with its issuer |
| Subscriptions | `chargeSavedCard` with a period in the `reference`, called by your scheduler, is a renewal that cannot charge twice. Plans and dunning belong in your application |
| Payouts | Another direction of money, with other rules: [architecture.md](architecture.md#room-for-wallets-payouts-and-bnpl) |
| Dashboard | `/metrics` feeds the one you already have |
