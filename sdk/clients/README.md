# Clients for other languages

Thin, typed clients for the [gateway](../docs/gateway.md). Their types and methods are generated from the
contract the SDK, REST and MCP share, so every language has the same operations, fields and errors. They hold
no payment rules: those live in one place, behind the gateway.

| Language | Install | Needs | Dependencies | Framework support |
| --- | --- | --- | --- | --- |
| [Python](python) | `pip install bridrail-fintech` | 3.11 | none | FastAPI, tested; any other through `verify_webhook` |
| [Go](go) | module in `clients/go` | 1.23 | none | `net/http` and routers built on it |
| [Rust](rust) | crate in `clients/rust` | 1.82 | reqwest, serde, hmac, sha2 | axum example |
| [PHP](php) | package in `clients/php` | 8.2 | curl, json | Laravel service provider and middleware |
| [Java](java) | `clients/java` | 17 | none | Spring example |
| [Ruby](ruby) | gem in `clients/ruby` | 3.2 | none | Rails example |

The Python client is on PyPI, and the others are not in a package index yet. For C#, Kotlin, Swift and others, generate a client from
[`openapi.json`](../openapi.json); only the webhook check is left to write, and it is five lines
([how](../docs/gateway.md#webhooks)).

TypeScript and JavaScript do not need the gateway: they use the [SDK itself](../README.md).

## The same everywhere

- The address and key come from `BRIDRAIL_URL` and `BRIDRAIL_KEY` unless you pass them.
- **Nothing is retried for you, and repeating is safe.** The same request within 24 hours returns the first
  result, with `replayed` set.
- An error has `code`, `outcome`, `retryable` and `nextStep`. When `outcome` is `unknown`, the money may have
  moved: look before you pay again.
- Redirects are never followed, because the key would go along. The key is left out when a client is printed.
- A webhook is refused when it is changed, unsigned, or more than five minutes old.

## Test them

```sh
npm run test:clients              # every language this machine has the tools for
npm run test:clients -- python go # only these
```

This starts one real gateway with the offline provider and runs the same scenario in every language: discover,
simulate, pay, repeat, refund, capture, five kinds of failure, and forged webhooks.
