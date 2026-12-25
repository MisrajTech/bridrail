# Progress

Last update: 2026-12-25, for the first release, version 0.2.0: `bridrail-fintech`, `bridrail-fintech-checkout` and `bridrail-fintech-mcp` on npm, and `bridrail-fintech` on PyPI. Nothing is in an MCP registry.

| Part | State | How it was checked |
| --- | --- | --- |
| SDK 0.2.1 (`sdk/`), the code of 0.2.0 | 25 defects fixed, stores for files, PostgreSQL and Redis, `bridrail sandbox` | 756 core and 150 checkout tests, six language clients, 824 template pictures |
| Code generator (`packages/builder`) | 7 front ends, 12 servers | 252 combinations generated; six in-process servers and six front ends paid in a browser with practice providers. Laravel, Rails and Spring only on stand-ins, because their registries are not reachable here |
| MCP (`packages/mcp`) | 21 tools, installable file | 95 tests; packed file with the official client. Not tried inside the apps themselves |
| Integrations | WooCommerce, OpenCart, Odoo, ERPNext, Medusa, generic kit | Inside the real products with practice providers. No live shop |

## Not done, and why
- No connector has met a real provider: that needs a test account with that provider.
- A real phone, Safari, Firefox and a screen reader: not available here.
- A native Arabic reader has not read the words.
- The Go, Rust, PHP, Java and Ruby clients in their registries.
