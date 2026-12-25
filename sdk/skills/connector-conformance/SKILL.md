---
name: connector-conformance
description: Hold a connector to the shared behaviour every other connector has.
---

# Connector conformance

## Steps

1. Fill in the fixture: `created`, every status in `retrieved`, `refunded`, and a genuine webhook.
2. In `tampered`, change each signed field, one at a time. If the amount is not signed, the connector must ask the provider before reporting it.
3. `npm test`. The suite covers lost answers, failover, refused credentials, double refunds and forged webhooks.
4. Add tests of your own for what is on the wire: amount format, authentication header, sandbox and production hosts.
5. Break the connector on purpose in five places (a status, a signed field, a sign, a host, an error branch) and check that a test fails each time.

## Rules

- Never weaken a shared case for one provider. If a rule is wrong, change it for all of them, in its own pull request.
