# Skills

For coding agents that add payments with `bridrail-fintech` 0.2.1 and `bridrail-fintech-checkout` 0.2.1. Copy a folder to where your agent reads skills, for example `.agents/skills/` in your project.

| Skill | For |
| --- | --- |
| [`bridrail-studio`](bridrail-studio/SKILL.md) | Designing the checkout by talking, and writing its code for any stack |
| [`bridrail-integrate`](bridrail-integrate/SKILL.md) | A first payment, a refund, reserving money |
| [`bridrail-checkout-ui`](bridrail-checkout-ui/SKILL.md) | The ready-made checkout in Arabic and English |
| [`bridrail-webhooks`](bridrail-webhooks/SKILL.md) | Receiving, proving and testing webhooks |
| [`bridrail-add-provider`](bridrail-add-provider/SKILL.md) | A second provider, a change of provider, or a connector of your own |
| [`bridrail-debug`](bridrail-debug/SKILL.md) | An error, a lost answer, a payment that does not add up |
| [`bridrail-go-live`](bridrail-go-live/SKILL.md) | The review before real money |

They work without the network. Where the [Bridrail MCP server](../packages/mcp/README.md) is connected, they use it.

`packages/mcp/test/skills.test.ts` checks them: length, headers, links, every command and name against the packed SDK, and it runs every sample marked `run`.

[`evals/`](evals) has five tasks for each skill with criteria that can be checked. **The evaluations have not been run yet**, so nothing here says how much the skills help.
