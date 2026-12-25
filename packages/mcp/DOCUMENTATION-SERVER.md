# The documentation server

This is the read-only server behind `https://rails.brdgpay.com/mcp`. The one that builds your payment page in your project is in [README.md](README.md).

An MCP server that lets an AI agent learn, plan and check a payment integration with `bridrail-fintech`: documentation in English and Arabic, the provider registry, tested code, configuration checks and simulated payments.

**It cannot move money.** Every tool is read-only or simulated. None calls a payment provider, and none accepts a credential, not even a test key.

> The remote server at `https://rails.brdgpay.com/mcp` is live and needs no key. You can also run it locally from this repository. `bridrail-fintech-mcp` on npm is the server that builds your page, and it has the documentation tools too, except `generate_integration`.

## Tools

| Tool | What it answers |
| --- | --- |
| `search_docs` | The best pages for a question, in English or Arabic |
| `get_doc` | One page as Markdown |
| `list_providers` | Providers by country, currency, method or operation, each with its status |
| `get_provider` | One provider: variables it needs, required fields, limits, and known issues with a workaround |
| `generate_integration` | Files for a task: `accept-payment`, `webhooks`, `refund`, `authorize-capture`, `failover`, `checkout-ui`, for `node`, `express`, `hono` or `nextjs` |
| `validate_config` | What is wrong with a `bridrail.config.json` or an agent policy |
| `simulate_payment` | What the real SDK would do with a payment, and why |
| `explain_error` | What an error code means and what is safe to do next, in English or Arabic |
| `get_changelog` | What changed, by version |

There are also resources (every page, and the SDK's JSON schemas) and five prompts: `integrate_payments`, `add_webhooks`, `debug_payment_error`, `add_provider`, `review_before_live`.

Each answer is structured, matches the tool's output schema, and has `sourceUrl` and `sdkVersion`. The links open the website; `get_doc` has the same text without it.

## Run it locally

Needs Node.js 22.18 or later and pnpm.

```sh
pnpm install
pnpm --filter @bridrail/mcp build     # writes dist/ and data/index.json from packages/content
node packages/mcp/dist/stdio.js       # speaks MCP on stdin and stdout
```

In every setup below, replace `/path/to/bridrail` with the absolute path of this repository.

**Start this server by its path.** Its name in this repository, `@bridrail/mcp`, is not on npm, so `npx` cannot start it. The command line of the SDK is on npm: `npx bridrail-fintech …`.

## Clients

Read in each client's documentation on 2026-12-24. The setups were not tried in the applications themselves; the protocol was tested with the official client library.

### Any MCP client

Most clients read this form from a settings file. The documentation of yours says which file that is:

```json
{ "mcpServers": { "bridrail": { "command": "node", "args": ["/path/to/bridrail/packages/mcp/dist/stdio.js"] } } }
```

[Documentation](https://modelcontextprotocol.io/docs/develop/connect-local-servers)

### Cursor

The same JSON, in `.cursor/mcp.json` in the project or `~/.cursor/mcp.json` for all projects. For the remote server: `{ "mcpServers": { "bridrail": { "url": "https://rails.brdgpay.com/mcp" } } }`.

On that day `cursor.com/docs/context/mcp` led to [docs.grok.com](https://docs.grok.com/build/agents-window/mcp), which has these paths and formats. Compare with what your version shows.

### VS Code

In `.vscode/mcp.json`. The top-level name is `servers`, and `type` is required.

```json
{ "servers": { "bridrail": { "type": "stdio", "command": "node", "args": ["/path/to/bridrail/packages/mcp/dist/stdio.js"] } } }
```

Or the remote server: `{ "servers": { "bridrail": { "type": "http", "url": "https://rails.brdgpay.com/mcp" } } }`. [Documentation](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) (read from a copy of 2026-11-04)

### Codex

```sh
codex mcp add bridrail -- node /path/to/bridrail/packages/mcp/dist/stdio.js
# or the remote server: codex mcp add bridrail --url https://rails.brdgpay.com/mcp
```

Or in `~/.codex/config.toml`:

```toml
[mcp_servers.bridrail]
command = "node"
args = ["/path/to/bridrail/packages/mcp/dist/stdio.js"]
```

[Documentation](https://developers.openai.com/codex/mcp)

### Gemini CLI

```sh
gemini mcp add bridrail node /path/to/bridrail/packages/mcp/dist/stdio.js
# or the remote server: gemini mcp add --transport http bridrail https://rails.brdgpay.com/mcp
```

In `settings.json` a remote server has `httpUrl`; `url` means the older SSE transport. [Documentation](https://geminicli.com/docs/tools/mcp-server/)

## What it does with your input

- **Secrets are refused.** Before anything else reads a call, its text, numbers and field names are searched for provider keys, tokens, private keys, card and bank account numbers, and long random strings. Such a call is refused. The value is not repeated in the answer and not logged. This is a net, not a promise: a short password without a telling name can pass. Of 6,000 random 24-byte keys, the test allows at most 30 to be missed.
- **UUIDs and hashes are refused too**, because many keys look like that. Use a short made-up reference such as `order_123`.
- **No customer data.** `simulate_payment` has no field for a customer. It makes one up.
- **Your environment is not used.** The local server removes provider variables from its own process when it starts, and simulates with made-up keys.
- **Limits.** 24,000 characters of arguments for each call, strict schemas, and unknown fields are refused.

## How it is made

`scripts/build-data.ts` writes `data/index.json`: pages and search index from `packages/content`, and registry, errors, schemas and changelog from the packed SDK. The server reads only that file, here and behind `https://rails.brdgpay.com/mcp`. Build again after changing a page.

`simulate_payment` and `validate_config` run the unchanged SDK with a transport that refuses to send. The generated code keeps its safety in the order and not in the idempotency key, which the SDK forgets after a day and at a restart. `test/attacks.test.ts` attacks it with restarts, two servers, slow answers, lost answers, wrong amounts, second payments and a warehouse that is down. The database is a stand-in in memory: each function says in a comment which condition its SQL needs. The files of `checkout-ui` keep orders in a shape of their own, so `refund` has to be connected to them by hand.

`generate_integration` has no code for saved cards, because the offline provider cannot run it and untested code is not handed out.

`src/known-issues.ts` holds the open defects of the SDK that users have to work around. A test shows the main ones with the packed SDK, and fails when one is gone, so that the warning goes too.

The server uses the low-level `Server` class of the MCP SDK. The high-level one validates arguments first and writes their names into its errors, where a secret could be repeated.

```sh
pnpm --filter @bridrail/mcp test
```
