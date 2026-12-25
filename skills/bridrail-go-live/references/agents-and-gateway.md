# Agents and the gateway

Only if the shop runs `npx bridrail-fintech serve`, or lets an AI agent act.

- [ ] **A grant with `refund_payment` has limits, and `approvalAbove` for each currency.** Refunds of one payment are counted together, whoever makes them. The SDK does not see a refund made on the provider's own site, so agents and people do not refund side by side.
- [ ] **One gateway for one tenant.** `providers` and `referencePrefix` narrow what an agent may read. They are not a wall between two shops.
- [ ] Every grant that executes has `limits` for each currency, in minor units, and `approvalAbove`.
- [ ] `"production": true` only on grants that were tried in the sandbox.
- [ ] `expiresAt` is set.
- [ ] `GATEWAY_API_KEY` is with the operator only. It may do everything.
- [ ] The key of an approver is on a machine that no agent uses.
- [ ] The gateway is on a private network, behind TLS, with only the webhook path public.
- [ ] No browser calls it. A gateway key does not belong in one.
- [ ] The state directory is on a local disk, and the audit log is copied elsewhere. `npx bridrail-fintech audit` finds changed lines, but not a log that was cut off at its end. Call it tamper-evident, not tamper-proof.
- [ ] The agent's MCP settings start the installed program: `"command": "npx", "args": ["--no-install", "bridrail-fintech", "mcp"]`, or the full path of `node_modules/.bin/bridrail-fintech`.

An agent that can run commands on the machine with the provider's keys is not held by any grant. The gateway on another machine is the boundary.

The Bridrail MCP server's `validate_config` with `kind: "policy"` checks a policy. Leave `keyHash` and `publicKey` out.
