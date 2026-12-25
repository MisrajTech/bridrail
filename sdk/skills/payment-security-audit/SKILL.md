---
name: payment-security-audit
description: Review a change for the ways payment code loses money or leaks data.
---

# Payment security audit

## Look for

- **Double charges:** a retry or failover after `outcome: 'unknown'`; a mutation sent without `mutation: true`; a new provider tried while the first is unresolved.
- **False payments:** `succeeded` from a webhook whose amount is not signed; an order fulfilled from the return page; a missing amount or currency check (`isPaid`).
- **Forged webhooks:** an empty or missing secret that still verifies; `===` instead of `sameSecret`; a parsed and re-serialised body; a shortened tag.
- **Leaks:** credentials or `raw` in an error, a trace event or a log; a secret in a URL; a redirect followed with an authorization header.
- **Card data:** any path that would let a card number or CVV through.
- **Test and live:** a test key accepted in production, or a live one in the sandbox.
- **Injection:** an id placed in a path without `encodeURIComponent`.

## Output

One line per finding: file, line, what an attacker or an unlucky timeout could do, and the test that will prove it fixed. Report vulnerabilities as `SECURITY.md` describes, not in a public issue.
