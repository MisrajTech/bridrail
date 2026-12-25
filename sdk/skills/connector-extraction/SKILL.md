---
name: connector-extraction
description: Adapt a connector from an upstream project into this library's Connector interface.
---

# Connector extraction

## Steps

1. `npx --no-install bridrail-fintech new-connector <id>`, then `npm run generate`. The scaffold passes its tests before you change anything; keep it that way.
2. Move over, in this order: hosts, authentication, status map, `create`, `retrieve`, `refund`, `verifyWebhook`, then the rest.
3. Leave behind: the upstream's HTTP client, retries, logging, configuration and error classes. The core has those.
4. Check every rule you copy against the official documentation. Upstream code can be wrong or old.
5. Credit the source in the file header and with `license-and-provenance`.

## Rules

- Use `context.http` with `mutation: true` on every call that changes something. This is what makes a lost answer `ambiguous_outcome`.
- Use `context.fail` for refusals, so that secrets are scrubbed.
- Map a status you do not recognise to `unknown`, never to `failed` or `succeeded`.
- One file per provider. Do not edit the client, the router or another connector.
