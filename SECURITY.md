# Security

## Report a weakness

Report it in private. Never open a public issue or discussion for it.

1. Open the **Security** tab of this repository.
2. Choose **Report a vulnerability**.

Only the maintainers can read the report. GitHub calls this [private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability).

No GitHub account? Write to [hello@misraj.ai](mailto:hello@misraj.ai) instead. Do not trust another address that you find elsewhere.

### What to send

- The version, and the provider if one is involved.
- The smallest file that shows the problem, with the offline `mock` provider or prepared answers.
- What happened, what you expected, and what somebody could gain by it.

### What to leave out

Real keys, card data and customer details. Do not test on accounts or shops that are not yours, and do not move real money to prove a point.

### What happens then

A maintainer answers in the report. Anything that can lose money, forge a payment or leak keys gets a fix or a plan. We name no times. You are named in the advisory only if you want to be.

## What counts

- A payment that can be made twice, for another amount or for another order.
- An order that counts as paid when it is not.
- A webhook that is accepted although it is forged or was changed.
- A key or a customer's details in a log, an error or an answer.
- An agent or a caller that gets past its limits.
- The MCP server repeating a secret, calling a provider or moving money.
- A way to run other code through the packages or the website.

A weakness in a provider's own system belongs to that provider.

## Versions

| Version | Security fixes |
| --- | --- |
| 0.2.1 | Yes, in the next version |
| 0.2.0 | Update to 0.2.1 |
| Later, before 1.0 | Only the latest minor version |

On npm this project has three packages: `bridrail-fintech`, `bridrail-fintech-checkout` and `bridrail-fintech-mcp`. On PyPI it has one, `bridrail-fintech`. It has published nothing in another registry, so a package there with one of these names is not from this project.

## Already known in 0.2.1

You do not have to report these:

- Seven providers go on calling a refunded payment paid. The SDK remembers the refunds that it made itself. It cannot see one made on the provider's own site. See [Refunds](packages/content/docs/en/refunds.mdx).
- How a webhook of ClickPay, Al Rajhi Bank and Geidea proves itself was not confirmed from text that the provider publishes. See a genuine one accepted in the sandbox first. See [Webhooks](packages/content/docs/en/webhooks.mdx).

Nobody independent has reviewed the code yet. The project claims no certification, and using it makes nobody PCI DSS compliant.
