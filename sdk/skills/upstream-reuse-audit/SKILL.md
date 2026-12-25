---
name: upstream-reuse-audit
description: Read candidate upstream connectors at source level and decide what to reuse, extract, wrap, adapt, generate or write.
---

# Upstream reuse audit

## Steps

1. Clone each candidate at a fixed commit, outside this repository. Do not run its code to read it.
2. Read the connector itself, not its README: authentication, request building, status map, error handling, webhook verification, tests.
3. Write down every point where candidates disagree with each other or with the official documentation. Those are the places where bugs live. Example from v0.1.0: `Intl` reports 0 decimals for IQD, ISO 4217 says 3.
4. Choose the first of these that works: reuse as it is, extract, wrap, adapt, generate from OpenAPI, write.
5. Refuse a dependency that brings a platform with it. The budget for runtime dependencies is 0.

## Done when

You can name, for each part of the connector, the source it will come from and why. Continue with `license-and-provenance`.
