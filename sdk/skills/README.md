# Skills

**Using the library:** [accept-payments](accept-payments/SKILL.md), for an agent that takes payments. The rest are for
working on it.

## Connector engineering

Instructions a person or a coding agent can follow, one folder each, in the `SKILL.md` format. They use only
commands in this repository.

Order of work for a new provider:

| Stage | Skill |
| --- | --- |
| Discover | [connector-discovery](connector-discovery/SKILL.md) |
| Inspect | [upstream-reuse-audit](upstream-reuse-audit/SKILL.md), [payment-api-analysis](payment-api-analysis/SKILL.md) |
| Reuse | [license-and-provenance](license-and-provenance/SKILL.md) |
| Adapt | [connector-extraction](connector-extraction/SKILL.md) or [connector-generation](connector-generation/SKILL.md), [schema-normalization](schema-normalization/SKILL.md) |
| Test | [connector-conformance](connector-conformance/SKILL.md) |
| Validate | [sandbox-validation](sandbox-validation/SKILL.md) |
| Review | [payment-security-audit](payment-security-audit/SKILL.md) |
| Release | [release-quality-gate](release-quality-gate/SKILL.md) |
| Maintain | [upstream-sync](upstream-sync/SKILL.md) |

Connectors are independent files with independent fixtures, so several people or agents can work at once, one
provider each. The shared interface and suite stay the same for all of them.
