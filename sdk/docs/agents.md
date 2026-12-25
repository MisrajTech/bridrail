# Payments for AI agents

An agent gets the same operations as an application, through the same engine, with less authority. Nothing about a
provider has to be in its prompt: it asks.

## Connect one

On your machine, in a folder where `bridrail-fintech` is installed, to discover providers and simulate payments. It cannot move
money or read payments:

```json
{ "mcpServers": { "payments": { "command": "npx", "args": ["--no-install", "bridrail-fintech", "mcp"], "env": { "PAYMENT_PROVIDER": "mock" } } } }
```

For anything that moves money, run the [gateway](gateway.md) and give the agent its address and a key of its own:

```sh
npx --no-install bridrail-fintech grant-key   # prints the key, and the hash that goes in the policy
npx --no-install bridrail-fintech serve --policy policy.json
# MCP (Streamable HTTP): http://127.0.0.1:8080/mcp, with "Authorization: Bearer <the agent's key>"
```

The server speaks MCP `2026-07-28` and the four revisions before it, with the batches of `2025-03-26`. Agents without MCP can use the
[command line](operations.md) or [REST](../openapi.json); for ones that read skills there is
[`accept-payments`](../skills/accept-payments/SKILL.md).

> **Where the credentials are is the real boundary.** An agent that can run commands or read files on the machine that
> holds them is limited by neither the policy nor this library. The gateway keeps provider credentials, the policy
> and the audit log on another machine; an agent on your own laptop with a shell does not have that protection.

## Four separate steps

| Stage | Operations | Contacts a provider | Granted |
| --- | --- | --- | --- |
| Discover | `list_providers`, `describe_provider`, `check_configuration` | no | `"discover"` |
| Simulate | `simulate_payment` | no | `"simulate"` |
| Read | `get_payment`, `find_payment`, `get_refund`, `simulate_change`, `reconcile_payments` | reads | `"read"` |
| Execute | `create_payment`, `capture_payment`, `void_payment`, `refund_payment`, `charge_saved_card` | changes | one by one, by name |

Authorization sits between simulating and executing, and is not an operation: no tool approves anything.

## The policy

```json
{
  "grants": [{
    "id": "support-agent",
    "keyHash": "…from grant-key…",
    "allow": ["discover", "simulate", "read", "refund_payment"],
    "providers": ["moyasar"],
    "referencePrefix": "web-",
    "limits": { "SAR": { "perTransaction": 50000, "perDay": 200000, "countPerDay": 20 } },
    "approvalAbove": { "SAR": 20000 },
    "expiresAt": "2027-06-30T00:00:00Z"
  }],
  "approvers": [{ "name": "amal", "publicKey": "…from approval-key…" }]
}
```

- Anything not granted is refused. A currency without a limit cannot be used.
- Amounts are minor units. Days are UTC days. Each operation has its own daily count.
- A void counts like a refund: on a payment that is not settled yet, it gives the money back.
- All refunds of a payment count together, the operator's and your application's too, under whichever of its ids. No agent can
  return more than was paid. [How that is counted](safety.md#one-payment-one-total-of-refunds)
- With `providers` or `referencePrefix`, `get_refund` answers only when the provider, or a refund made here, shows that the refund
  belongs to a payment of that grant. Somebody else's payment is refused before anything about it is said.
- `approvalAbove: 0` asks every time. A currency missing from `approvalAbove` always needs approval.
- `"production": true` is needed for real money. Without it the grant only executes in the sandbox.
- Only the operator can set `webhookUrl` and `providerOptions`: they can redirect notifications.
- `returnUrl` can be set by the agent. Check it if your customers would trust the page they come back to.

A misspelt field, or an executing grant without limits, stops the server from starting.
[Schema](../policy.schema.json)

## Approvals

1. The agent gets `approval_required` with an `approvalRequest`, and gives that to a person.
2. The person runs `bridrail-fintech approve <request> --key approver.pem` and sees the operation, amount, currency and whole
   input. They type the amount to confirm, and get a token valid for 15 minutes.
3. The agent sends the same request with `approval` set to the token.

The signature covers the caller, environment, attempt, amount, currency and every field of the input. Change one and it
does not count. The attempt can execute once, so neither can the token be used twice. The gateway only has the public
key, so nobody who breaks into it can approve. Make the key with `approval-key`, on a machine no agent uses.

## The same request twice

Agents repeat themselves. Here that is harmless: the same request within 24 hours returns the first result, marked
`"replayed": true`. A payment is recognised by its `reference`; a capture, void or refund by its content. For a real
second attempt, or a second equal refund, pass a new `idempotencyKey`. It counts against the limits like any other.

After `ambiguous_outcome` the attempt stays blocked and keeps counting against the limit. A refund also keeps its place in the
total of that payment, until [a person has settled it](safety.md#one-payment-one-total-of-refunds).

## The audit log

`audit.jsonl` in the state directory, one line per event: who, which operation, amount, reference, approver, result.
No customer data. The `intent` line is on disk before the provider is called; if it cannot be written, nothing is sent.

```sh
npx --no-install bridrail-fintech audit --state /var/lib/bridrail
```

This finds changed, removed or reordered lines, and executions with no recorded result. It cannot find a log cut off at
the end or rebuilt from scratch by someone with write access, so copy the file or its last hash somewhere else.

## Errors

Every error has a `nextStep` in plain words, such as *"Do NOT repeat this or use another provider. Use find_payment"*.
[All codes](operations.md#errors)

## What this does not do

- It does not stop an agent from being talked into something that its policy allows. Set limits with that in mind.
- Fees are only estimated from rates you configure. Without them it says so.
- `reconcile_payments` compares up to 50 payments you name. It does not find payments you never recorded, or settlements.
- State files are for one machine. For several, use `PostgresState` from `bridrail-fintech/store`: [stores.md](stores.md).

## Try it

```sh
npm run build
node examples/demos/1-switch-provider.mjs     # four providers, one application
node examples/demos/2-agent-discovers.mjs     # discovers and simulates over MCP, told nothing about providers
node examples/demos/3-agent-executes.mjs      # limits, approval, execution, replay and audit, in the sandbox
```
