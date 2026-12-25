---
name: connector-generation
description: Write a connector from a provider's documentation or OpenAPI file when nothing suitable exists to adapt.
---

# Connector generation

## Steps

1. Finish `payment-api-analysis` first. Do not generate from memory.
2. `npx --no-install bridrail-fintech new-connector <id>` and replace the made-up API piece by piece.
3. Take fixtures from the documentation's own examples, with real ids and keys removed.
4. Compute expected signatures in the test from the documented formula, with `node:crypto`. Do not call the connector's own helper: it would agree with its own mistake.
5. Look for a published worked example of the signature and pin it in a test.

## Rules

- A model may write the code. A person reads every line that handles money, status or signatures before it is merged.
- Under 220 source lines. If it needs more, it is probably doing something the core should do.
