---
name: release-quality-gate
description: Decide whether a version may be released.
---

# Release quality gate

## Must pass

1. `npm run check`: generated files, types, tests, coverage, build, clean install, budgets.
2. `npm run reproducible`
3. `npm audit --audit-level=high`
4. `npm run sbom`, with no difference left uncommitted.
5. `payment-security-audit` on everything since the last tag, by someone who did not write it.
6. `CHANGELOG.md` has an entry. A removed or renamed error code, status or field is a major version.
7. Every claim in `README.md` can be traced to a test, the registry or `docs/benchmarks.md`.

## Rules

- "Verified" is only for providers with evidence in the registry.
- A maintainer pushes the tag and approves publishing. Do not automate that step.
- When a gate fails, fix the cause. Raising a budget needs its own pull request and a reason.
