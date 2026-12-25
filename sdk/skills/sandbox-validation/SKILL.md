---
name: sandbox-validation
description: Run a connector against the provider's real sandbox and record the evidence.
---

# Sandbox validation

## Steps

1. Get your own sandbox credentials. Put them in environment variables, never in a file in this repository.
2. `npm run build && MOYASAR_SECRET_KEY=sk_test_… npm run sandbox -- moyasar`
3. Pay with the provider's published test card, then press Enter. The script checks status, amount and reference, and refunds half where that is possible.
4. Repeat with a card that is declined.
5. Point the provider's webhooks at a tunnel to `examples/node-server.mjs` and confirm that a genuine one is accepted.
6. Read the report in `docs/verification/`. Remove anything personal.
7. Set `sandboxVerified: { "date": "…", "evidence": "docs/verification/….json" }` in `registry/research.json` and run `npm run generate`.
8. Where the sandbox answered differently from the fixtures, change the fixtures first, see the test fail, then fix the connector.

## Rules

- Sandbox only. A live payment needs the merchant's written approval, and is not part of this skill.
- No report, no claim. The registry test rejects a claim without evidence.
