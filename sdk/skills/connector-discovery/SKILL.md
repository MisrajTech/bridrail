---
name: connector-discovery
description: Find a payment provider's official API, sandbox and existing open-source implementations before any connector work starts.
---

# Connector discovery

## Steps

1. Look in `registry/research.json`. Another person may have done this already.
2. Find the provider's own server API documentation, its `llms.txt` or OpenAPI file, and its official SDKs. Prefer these to everything else.
3. Search the npm and GitHub indexes for connectors in any language. Note licence, last commit and whether it has tests.
4. Answer: which countries sign merchants, which currencies, which methods, how a customer is handed over (redirect, form, widget), how to get sandbox access, and whether that access is free.
5. Add or update the entry in `registry/research.json`, then run `npm run generate`.

## Rules

- A link you did not open does not go in. Leave `documentation` as `null` and say so in `limitations`.
- `sandbox.available` is `null` until someone confirms it.
- Client-side SDKs do not count as a server API.

## Done when

The entry exists, `npm run check:generated` passes, and `upstream-reuse-audit` has a list of candidates.
